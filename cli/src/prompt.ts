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
    const onData = (char: string) => {
      if (char === '\r' || char === '\n' || char === '\u0004') {
        input.setRawMode(false);
        input.pause();
        input.removeListener('data', onData);
        output.write('\n');
        resolve(value);
      } else if (char === '\u0003') {
        input.setRawMode(false);
        output.write('\n');
        process.exit(1);
      } else if (char === '\u007f' || char === '\b') {
        if (value.length > 0) {
          value = value.slice(0, -1);
          output.write('\b \b');
        }
      } else {
        value += char;
        output.write('*');
      }
    };
    input.on('data', onData);
  });
}
