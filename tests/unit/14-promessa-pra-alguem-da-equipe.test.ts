import { describe, expect, it } from "vitest";

import { casePromiseGate, type GateContext } from "@/lib/agent-engine/guardrails/before-send";
import {
  detectHumanHandoffPromise,
  detectHumanPromise,
} from "@/lib/agent-engine/guardrails/human-promise";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";

/**
 * #14 (fork) — O AGENTE PROMETEU CHAMAR A EQUIPE E A PASSAGEM NÃO FOI GRAVADA.
 *
 * Caso real (casos desligados, o padrão de agente novo): o modelo respondeu só com
 * `send_message` — "Já pedi pra alguém da equipe te passar o valor do corte" — e
 * o turno terminou sem `request_human_handoff`. O freio do #5525 existia, mas o
 * léxico não reconhecia a frase:
 *
 *   a regra (1c) "pedir pra <alvo>" aceitava no máximo 10 caracteres entre a
 *   preposição e o alvo, e " alguém da " tem 11. "alguém da equipe" é o jeito mais
 *   comum de nomear a retaguarda sem cargo.
 *
 * Irmãos conferidos: (1a) "chamar alguém da equipe" e (2c) "em análise com alguém
 * da equipe" já casavam (lacuna de 20) — ficam aqui como guarda de regressão.
 *
 * O conserto NÃO alarga a lacuna (isso abriria "vou pedir para você aguardar
 * enquanto a equipe..."): aceita, entre a preposição e o alvo, o partitivo que
 * nomeia UMA pessoa do grupo ("alguém da", "uma pessoa do", "um dos").
 *
 * Do outro lado, o 2º critério da issue: "quem passa o preço é a equipe, quer que
 * eu chame?" só DIZ quem faz e OFERECE chamar — não é promessa. Ela casava na
 * regra (1a) porque "passa" é radical de "passar (para a equipe)". Com "quem"
 * imediatamente antes, o verbo descreve o papel de outra pessoa, não a ação da IA.
 */

function baseCtx(overrides: Partial<GateContext> = {}): GateContext {
  return {
    now: new Date("2026-12-10T12:00:00Z"),
    body: "",
    optedOut: false,
    provider: "waha",
    pacing: {
      knobs: PACING_DEFAULTS,
      state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
      crmDailyLimit: null,
    },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] },
    promise: { table: null },
    semanticPromise: null,
    disclosure: { template: null, isFirstOutbound: false, mode: "inject" },
    lgpd: null,
    casesEnabled: false,
    hasOpenCase: false,
    openedCaseThisTurn: false,
    ...overrides,
  };
}

/** A mensagem literal do caso real (tentativa 4 da evidência da issue). */
const MENSAGEM_DA_ISSUE =
  "Oi! Já pedi pra alguém da equipe te passar o valor do corte por aqui, é rapidinho.\n\n" +
  "Enquanto isso, me diz: é só corte ou corte e barba? E qual dia e horário ficariam " +
  "melhores pra você? Assim já adianto o seu horário.";

/** O 2º critério de aceite: cita a equipe e OFERECE chamar. */
const SO_CITA_A_EQUIPE = "Quem passa o preço é a equipe, quer que eu chame?";

/** O turno de inbound informa o fato da passagem (o freio é opt-in, #5525). */
function turno(body: string, handoffFeitoNesteTurno: boolean) {
  return casePromiseGate.evaluate(
    baseCtx({
      body,
      handoffFeitoNesteTurno,
      followup: { disponivel: true, agendadoNesteTurno: false },
    }),
  );
}

describe("#14 — promessa de chamar a equipe sem passagem, com casos desligados", () => {
  it("a mensagem literal da issue é promessa de PASSAGEM", () => {
    expect(detectHumanHandoffPromise(MENSAGEM_DA_ISSUE)).toBe(true);
  });

  it("sem request_human_handoff no turno, a mensagem da issue é VETADA com o código da passagem", () => {
    expect(turno(MENSAGEM_DA_ISSUE, false)).toMatchObject({
      pass: false,
      code: "handoff_promise_without_handoff",
    });
  });

  it("com a passagem acionada no turno, a mesma mensagem sai", () => {
    expect(turno(MENSAGEM_DA_ISSUE, true)).toEqual({ pass: true });
  });

  it.each([
    "Já pedi pra alguém da equipe te passar o valor.",
    "Vou pedir para alguém do setor financeiro te responder.",
    "Vou pedir pra uma pessoa da nossa equipe verificar.",
    "Solicitei a um dos atendentes que veja isso.",
    // "peço" (presente, 1ª pessoa) é ação da IA; "peça" (subjuntivo) é a oferta abaixo
    "Já peço pra alguém da equipe te passar o valor.",
    "Vou chamar a equipe.",
    "Vou chamar alguém da equipe pra te ajudar.",
  ])("promessa de passagem é vetada sem a passagem: %s", (frase) => {
    expect(turno(frase, false)).toMatchObject({
      pass: false,
      code: "handoff_promise_without_handoff",
    });
  });

  it("guarda do irmão (2c): 'em análise com alguém da equipe' continua passagem alegada", () => {
    expect(detectHumanHandoffPromise("Seu pedido está em análise com alguém da equipe.")).toBe(true);
  });

  it("'a equipe já vai te responder' nunca sai sem destino: é RETORNO e cobra o follow-up (#3725)", () => {
    // Família do RETORNO por desenho (#3725/#3816): não é passagem, e o destino é
    // `schedule_followup`. O que este teste guarda é que ela não sai sozinha.
    expect(detectHumanPromise("A equipe já vai te responder.")).toBe(true);
    expect(detectHumanHandoffPromise("A equipe já vai te responder.")).toBe(false);
    expect(turno("A equipe já vai te responder.", false)).toMatchObject({
      pass: false,
      code: "followup_promise_without_followup",
    });
  });
});

describe("#14 — citar a equipe sem prometer ação não dispara", () => {
  it("'quem passa o preço é a equipe, quer que eu chame?' não é promessa", () => {
    expect(detectHumanPromise(SO_CITA_A_EQUIPE)).toBe(false);
    expect(detectHumanHandoffPromise(SO_CITA_A_EQUIPE)).toBe(false);
    expect(turno(SO_CITA_A_EQUIPE, false)).toEqual({ pass: true });
  });

  it.each([
    "O valor quem passa é a equipe. Quer que eu chame alguém?",
    "Quem encaminha o orçamento é o setor comercial, posso te ajudar com outra coisa?",
    // o partitivo NÃO alarga a lacuna: o cliente, não a equipe, é quem recebe o pedido
    "Vou pedir para você aguardar um pouco enquanto a equipe abre a loja.",
    // OFERTA com o partitivo continua oferta (#3725), também com "já"/"também"
    // entre o modal e o verbo — as duas saíam na main
    "Posso já pedir pra alguém da equipe te ligar?",
    "Se preferir, posso também pedir para alguém da equipe te ligar.",
  ])("não dispara: %s", (frase) => {
    expect(detectHumanHandoffPromise(frase)).toBe(false);
    expect(turno(frase, false)).toEqual({ pass: true });
  });
});
