import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { DONO_DESTE_REPO, NAMESPACE_DESTE_REPO } from "./_identidade-deste-repo";

/**
 * O kit deste fork instala e atualiza com as imagens DESTE fork. Arquivo só do fork.
 *
 * Medido em 27/12/2026, instalando do zero numa máquina limpa: o app veio do fork
 * porque a imagem dele foi informada à mão; o worker e o agendador vieram do projeto
 * original. O CI estava verde: os dois testes do namespace pulam a corrida de um fork
 * enquanto `NAMESPACE_DESTE_REPO` disser que este repositório é o original.
 *
 * Por isso o endereço do original está escrito aqui, e não lido de lá: se um sync
 * trouxer os arquivos dele de volta, inclusive aquele literal, este teste reprova.
 */

const RAIZ = process.cwd();
const IMAGENS_DO_ORIGINAL = "ghcr.io/melgarafael";

const naRaiz = (padrao: RegExp) => fs.readdirSync(RAIZ).filter((nome) => padrao.test(nome)).sort();
const ler = (arquivo: string) => fs.readFileSync(path.join(RAIZ, arquivo), "utf8");

describe("o kit deste fork usa as imagens deste fork", () => {
  it("a atualização grava no .env as quatro imagens do fork, na mesma versão", () => {
    const saida = execFileSync(
      "bash",
      [
        "-c",
        `
        source hostgator-setup-kit/_common.sh
        env=$(mktemp)
        trap 'rm -f "$env"' EXIT
        gravar_imagens "$env" 1.2.3 >/dev/null 2>&1
        grep -E '^(APP|WORKER|SCHEDULER|VOICE_AGENT)_IMAGE=' "$env"
      `,
      ],
      { cwd: RAIZ, encoding: "utf8" },
    );
    expect(saida.replace(/['"]/g, "").trim().split("\n").sort()).toEqual([
      `APP_IMAGE=${NAMESPACE_DESTE_REPO}/deskcommcrm:1.2.3`,
      `SCHEDULER_IMAGE=${NAMESPACE_DESTE_REPO}/deskcomm-scheduler:1.2.3`,
      `VOICE_AGENT_IMAGE=${NAMESPACE_DESTE_REPO}/deskcomm-voice-agent:1.2.3`,
      `WORKER_IMAGE=${NAMESPACE_DESTE_REPO}/deskcomm-worker:1.2.3`,
    ]);
  });

  it("nada que instala, atualiza ou sobe o CRM aponta para as imagens do original", () => {
    const arquivos = [
      ...naRaiz(/^(docker-compose.*\.ya?ml|Dockerfile.*|\.env.*\.example)$/),
      ...fs
        .readdirSync(path.join(RAIZ, "hostgator-setup-kit"))
        .filter((nome) => nome.endsWith(".sh"))
        .map((nome) => `hostgator-setup-kit/${nome}`),
    ];
    // Sem este piso, uma pasta renomeada daria lista vazia e verde por falta de leitura.
    expect(arquivos).toEqual(
      expect.arrayContaining(["docker-compose.prod.yml", "hostgator-setup-kit/_common.sh"]),
    );

    const achados = arquivos.flatMap((arquivo) =>
      ler(arquivo)
        .split("\n")
        .map((linha, i) => ({ onde: `${arquivo}:${i + 1}`, linha: linha.trim() }))
        .filter(({ linha }) => linha.includes(IMAGENS_DO_ORIGINAL) && !linha.startsWith("#"))
        .map(({ onde }) => onde),
    );
    expect(achados).toEqual([]);
  });

  it("toda imagem nossa diz que saiu deste repositório", () => {
    const origens = naRaiz(/^Dockerfile(\..+)?$/).map((arquivo) => [
      arquivo,
      ler(arquivo).match(/org\.opencontainers\.image\.source="([^"]+)"/)?.[1],
    ]);
    const repo = `https://github.com/${DONO_DESTE_REPO}/DeskcommCRM`;
    expect(origens).toEqual([
      ["Dockerfile", repo],
      ["Dockerfile.scheduler", repo],
      ["Dockerfile.voice-agent", repo],
      ["Dockerfile.worker", repo],
    ]);
  });
});
