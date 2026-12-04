import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

export async function askText(question: string, defaultValue?: string): Promise<string> {
  const rl = readline.createInterface({ input, output });
  try {
    const suffix = defaultValue ? ` (${defaultValue})` : '';
    const answer = await rl.question(`${question}${suffix}: `);
    return answer.trim() || defaultValue || '';
  } finally {
    rl.close();
  }
}

/**
 * Pergunta de confirmação explícita (padrão: NÃO). Retorna true somente para "s", "sim", "y" ou "yes".
 */
export async function askConfirm(question: string): Promise<boolean> {
  const answer = (await askText(`${question} [s/N]`)).trim().toLowerCase();
  return ['s', 'sim', 'y', 'yes'].includes(answer);
}

export async function askSecret(question: string): Promise<string> {
  if (!input.isTTY) {
    return askText(question);
  }
  return new Promise((resolve) => {
    output.write(`${question}: `);
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');

    let value = '';
    let done = false;

    const finish = () => {
      done = true;
      input.setRawMode(false);
      input.pause();
      input.removeListener('data', onData);
      output.write('\n');
    };

    // Um chunk pode conter vários caracteres (ex.: colar a senha + Enter), então
    // processamos caractere por caractere.
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (done) return;
        if (char === '\r' || char === '\n' || char === '\u0004') {
          finish();
          resolve(value);
          return;
        } else if (char === '\u0003') {
          finish();
          process.exit(1);
        } else if (char === '\u007f' || char === '\b') {
          if (value.length > 0) {
            value = Array.from(value).slice(0, -1).join('');
            output.write('\b \b');
          }
        } else {
          value += char;
          output.write('*');
        }
      }
    };
    input.on('data', onData);
  });
}
