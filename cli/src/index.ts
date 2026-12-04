#!/usr/bin/env node
import { Command } from 'commander';
import { execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pc from 'picocolors';
import { getConfigPath, getDefaultWorkspaceDir, loadConfig, saveConfig } from './config.js';
import {
  createVaultVerifier,
  decryptText,
  encryptText,
  verifyVaultPassphrase,
} from './crypto.js';
import {
  fetchAccounts,
  fetchDatabases,
  fetchProjects,
  fetchProjectVault,
  fetchUserProfile,
  saveProjectCloud,
  saveProjectVaultCloud,
  saveUserProfileCloud,
  signInWithEmailPassword,
} from './firebase.js';
import { askConfirm, askSecret, askText } from './prompt.js';
import type { AccountProfile, DatabaseConnection, EnvFileEntry, Project } from './types.js';

function existsSyncSafe(target: string): Promise<boolean> {
  return fs
    .access(target)
    .then(() => true)
    .catch(() => false);
}

function fail(message: string): never {
  throw new Error(message);
}

/** Nome seguro de pasta/arquivo: apenas [A-Za-z0-9._-], sem '.' / '..'. */
const SAFE_NAME_RE = /^[A-Za-z0-9._-]+$/;
/** Hosts / aliases SSH: sem espaços, metacaracteres ou '-' inicial (evita injeção de opções). */
const SSH_HOST_ALIAS_RE = /^[A-Za-z0-9._-]+$/;
const SSH_JUMP_HOST_RE = /^[A-Za-z0-9._@-]+$/;
/** Arquivos .env aceitos na restauração: .env, .env.local, .env.production etc. */
const ENV_FILE_RE = /^\.env[\w.-]*$/;
/** Identificadores para psql/mysql (host, usuário, banco). */
const DB_HOST_RE = /^[A-Za-z0-9._:-]+$/;
const DB_USER_RE = /^[A-Za-z0-9._@$-]+$/;
const DB_NAME_RE = /^[A-Za-z0-9._$-]+$/;

function isSafeToken(value: string, re: RegExp): boolean {
  return value.length > 0 && !value.startsWith('-') && re.test(value);
}

function parsePort(value: unknown, fallback: number): number {
  const port = value === undefined || value === null || value === '' ? fallback : Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    fail(`Porta inválida: ${String(value)} (esperado inteiro entre 1 e 65535).`);
  }
  return port;
}

function openUrlInBrowser(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    console.error(pc.red(`✗ URL inválida ignorada: ${url}`));
    return;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    console.error(pc.red(`✗ Apenas URLs http/https podem ser abertas (ignorado: ${url})`));
    return;
  }
  const safeUrl = parsed.toString();
  const platform = process.platform;
  if (platform === 'win32') {
    // Evita `cmd /c start`, que interpreta metacaracteres (&, |, ^) da URL
    spawnSync('rundll32', ['url.dll,FileProtocolHandler', safeUrl], { stdio: 'ignore' });
  } else if (platform === 'darwin') {
    spawnSync('open', [safeUrl], { stdio: 'ignore' });
  } else {
    spawnSync('xdg-open', [safeUrl], { stdio: 'ignore' });
  }
}

/** Aceita apenas https://, ssh:// ou o formato scp `git@host:owner/repo(.git)`. */
function validateCloneUrl(url: string): string {
  const scpLike = /^git@[A-Za-z0-9._-]+:[A-Za-z0-9._~\/-]+$/;
  if (url.startsWith('-')) {
    fail(`URL de clone inválida: ${url}`);
  }
  if (scpLike.test(url)) return url;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'ssh:') return url;
  } catch {
    // cai no erro abaixo
  }
  return fail(`URL de clone não permitida (use https://, ssh:// ou git@host:owner/repo): ${url}`);
}

function getEffectiveSshUrl(project: Project, account?: AccountProfile): string | undefined {
  const ssh = project.git?.sshUrl;
  if (!ssh) return undefined;
  if (account?.sshHostAlias) {
    if (!isSafeToken(account.sshHostAlias, SSH_HOST_ALIAS_RE)) {
      fail(`Alias SSH inválido na conta "${account.label}": ${account.sshHostAlias}`);
    }
    return ssh.replace(/^git@[^:]+:/, `git@${account.sshHostAlias}:`);
  }
  return ssh;
}

/**
 * Procura um item por id/slug/nome. Correspondência exata (sem diferenciar maiúsculas) tem prioridade;
 * se houver só correspondências parciais, exige que seja única.
 */
function findByQuery<T>(
  items: T[],
  query: string,
  exactKeys: (item: T) => Array<string | undefined>,
  partialKeys: (item: T) => Array<string | undefined>,
  describe: (item: T) => string,
  label: string
): T | undefined {
  const q = query.toLowerCase();
  const exact = items.filter((it) => exactKeys(it).some((k) => k !== undefined && k.toLowerCase() === q));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    fail(`"${query}" corresponde a mais de um ${label}: ${exact.map(describe).join(', ')}. Seja mais específico.`);
  }
  const partial = items.filter((it) => partialKeys(it).some((k) => k !== undefined && k.toLowerCase().includes(q)));
  if (partial.length > 1) {
    fail(
      `"${query}" é ambíguo — ${partial.length} ${label}s correspondem: ${partial.map(describe).join(', ')}. Use o slug exato.`
    );
  }
  if (partial.length === 1) {
    console.log(pc.dim(`→ Usando ${label} "${describe(partial[0])}" (correspondência parcial de "${query}").`));
    return partial[0];
  }
  return undefined;
}

function findProjectByQuery(projects: Project[], query: string): Project | undefined {
  return findByQuery(
    projects,
    query,
    (p) => [p.id, p.slug, p.name, p.git?.repo],
    (p) => [p.slug, p.name],
    (p) => p.slug,
    'projeto'
  );
}

function findDatabaseByQuery(dbs: DatabaseConnection[], query: string): DatabaseConnection | undefined {
  return findByQuery(
    dbs,
    query,
    (d) => [d.id, d.slug, d.name],
    (d) => [d.slug, d.name],
    (d) => d.slug,
    'banco'
  );
}

async function confirmProdDatabase(db: DatabaseConnection): Promise<void> {
  if (db.environment !== 'prod') return;
  const ok = await askConfirm(
    pc.red(`⚠ "${db.name}" é um banco de PRODUÇÃO. Deseja continuar?`)
  );
  if (!ok) fail('Operação cancelada pelo usuário.');
}

function resolveProjectFolder(workspaceDir: string, project: Project): string {
  const folder = project.localFolderName || project.git?.repo || project.slug;
  if (!folder || folder === '.' || folder === '..' || !SAFE_NAME_RE.test(folder)) {
    fail(`Nome de pasta inválido para o projeto "${project.slug}": ${JSON.stringify(folder)}`);
  }
  const base = path.resolve(workspaceDir);
  const target = path.resolve(base, folder);
  const rel = path.relative(base, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    fail(`A pasta do projeto "${project.slug}" ficaria fora do workspace (${base}).`);
  }
  return target;
}

async function ensureGitRepo(dir: string): Promise<void> {
  if (!(await existsSyncSafe(path.join(dir, '.git')))) {
    fail(`A pasta ${dir} já existe mas não é um repositório Git (sem .git). Remova-a ou escolha outra pasta.`);
  }
}

/**
 * Grava um arquivo .env com permissão 0600. Se já existir com conteúdo diferente, faz backup em <nome>.bak.
 */
async function writeEnvFile(targetDir: string, fileName: string, content: string): Promise<string | null> {
  const safeName = path.basename(fileName);
  if (!ENV_FILE_RE.test(safeName)) {
    console.error(pc.yellow(`⚠ Nome de arquivo não permitido no cofre (ignorado): ${JSON.stringify(fileName)}`));
    return null;
  }
  const outPath = path.join(targetDir, safeName);
  if (await existsSyncSafe(outPath)) {
    const current = await fs.readFile(outPath, 'utf8');
    if (current !== content) {
      const bakPath = `${outPath}.bak`;
      await fs.writeFile(bakPath, current, { encoding: 'utf8', mode: 0o600 });
      await fs.chmod(bakPath, 0o600).catch(() => undefined);
      console.log(pc.yellow(`→ ${safeName} existente tinha conteúdo diferente; backup salvo em ${bakPath}`));
    }
  }
  await fs.writeFile(outPath, content, { encoding: 'utf8', mode: 0o600 });
  await fs.chmod(outPath, 0o600).catch(() => undefined);
  return outPath;
}

async function promptValidPassphrase(allowCreate = false): Promise<string> {
  const profile = await fetchUserProfile();
  const passphrase = await askSecret('Senha Mestra do Cofre E2EE');

  if (profile?.vaultVerifier) {
    const ok = verifyVaultPassphrase(profile.vaultVerifier, passphrase);
    if (!ok) {
      throw new Error('Senha Mestra incorreta.');
    }
    return passphrase;
  }

  if (!allowCreate) {
    throw new Error('Cofre E2EE ainda não foi inicializado neste usuário.');
  }

  if (passphrase.length < 8) {
    throw new Error('A Senha Mestra deve ter pelo menos 8 caracteres.');
  }
  const confirmation = await askSecret('Confirme a nova Senha Mestra');
  if (confirmation !== passphrase) {
    throw new Error('As senhas informadas não conferem. Nada foi alterado.');
  }
  const now = new Date().toISOString();
  await saveUserProfileCloud(
    {
      createdAt: profile?.createdAt || now,
      vaultVersion: 1,
      vaultVerifier: createVaultVerifier(passphrase),
      updatedAt: now,
    },
    profile?.createdAt
      ? ['vaultVerifier', 'vaultVersion', 'updatedAt']
      : ['vaultVerifier', 'vaultVersion', 'updatedAt', 'createdAt']
  );
  return passphrase;
}

const program = new Command();

program
  .name('paradise')
  .description(
    'PARADISE CLI — Acesse seus projetos GitHub/GitLab/Vercel/Firebase/GCP e restaure .env em qualquer computador'
  )
  .version('1.0.0');

// ---------------------------------------------------------------------------
// paradise init
// ---------------------------------------------------------------------------
program
  .command('init')
  .description('Configura a conexão do CLI com o seu projeto Firebase e pasta de trabalho local')
  .option('--api-key <key>', 'Firebase Web API Key')
  .option('--project-id <id>', 'Firebase Project ID')
  .option('--workspace <dir>', 'Pasta local onde os repositórios serão clonados')
  .action(async (opts: { apiKey?: string; projectId?: string; workspace?: string }) => {
    const current = await loadConfig();
    const firebaseApiKey =
      opts.apiKey || (await askText('Firebase Web API Key', current.firebaseApiKey));
    const firebaseProjectId =
      opts.projectId || (await askText('Firebase Project ID', current.firebaseProjectId));
    const workspaceDir =
      opts.workspace ||
      (await askText('Pasta padrão dos seus projetos', current.workspaceDir || getDefaultWorkspaceDir()));

    await saveConfig({
      ...current,
      firebaseApiKey,
      firebaseProjectId,
      workspaceDir,
    });

    console.log(pc.green('✓ Configuração salva em'), pc.dim(getConfigPath()));
    console.log(pc.cyan('Próximo passo: rode `paradise login` para autenticar sua conta.'));
  });

// ---------------------------------------------------------------------------
// paradise login
// ---------------------------------------------------------------------------
program
  .command('login')
  .description('Autentica com seu Email e Senha do Firebase Auth')
  .option('-e, --email <email>', 'E-mail da conta')
  .action(async (opts: { email?: string }) => {
    const config = await loadConfig();
    if (!config.firebaseApiKey || !config.firebaseProjectId) {
      console.error(pc.red('✗ Rode `paradise init` antes de fazer login.'));
      process.exit(1);
    }

    const email = opts.email || (await askText('E-mail Firebase', config.email));
    const password = await askSecret('Senha Firebase');

    const auth = await signInWithEmailPassword(config.firebaseApiKey, email, password);
    await saveConfig({
      ...config,
      email: auth.email,
      uid: auth.uid,
      idToken: auth.idToken,
      refreshToken: auth.refreshToken,
      tokenExpiresAt: Date.now() + auth.expiresIn * 1000 - 60_000,
    });

    console.log(pc.green(`✓ Logado com sucesso como ${auth.email}!`));
    console.log(pc.dim(`Workspace local: ${config.workspaceDir}`));
  });

// ---------------------------------------------------------------------------
// paradise list
// ---------------------------------------------------------------------------
program
  .command('list')
  .alias('ls')
  .description('Lista todos os seus projetos do Hub com status local neste computador')
  .option('-q, --query <text>', 'Filtrar por nome, slug ou tag')
  .action(async (opts: { query?: string }) => {
    const config = await loadConfig();
    const [projects, accounts] = await Promise.all([fetchProjects(), fetchAccounts()]);
    const accMap = new Map(accounts.map((a) => [a.id, a]));

    const filtered = opts.query
      ? projects.filter((p) =>
          `${p.name} ${p.slug} ${p.tags.join(' ')}`.toLowerCase().includes(opts.query!.toLowerCase())
        )
      : projects;

    if (filtered.length === 0) {
      console.log(pc.yellow('Nenhum projeto encontrado.'));
      return;
    }

    console.log(pc.bold(`\nPARADISE — ${filtered.length} projeto(s) (workspace: ${config.workspaceDir})\n`));

    for (const p of filtered) {
      let isLocal = false;
      let invalidFolder = false;
      try {
        isLocal = await existsSyncSafe(resolveProjectFolder(config.workspaceDir, p));
      } catch {
        invalidFolder = true;
      }
      const statusTag = invalidFolder
        ? pc.red('[INVÁLIDO]')
        : isLocal
          ? pc.green('[CLONADO]')
          : pc.dim('[NUVEM]  ');
      const fav = p.favorite ? pc.yellow('★ ') : '  ';
      const providers: string[] = [];
      if (p.git) providers.push(p.git.provider);
      if (p.vercel) providers.push('vercel');
      if (p.firebase) providers.push('firebase');
      if (p.gcp) providers.push('gcp');
      if (p.hasEnvVault) providers.push(pc.green('.env'));

      const acc = p.accountId ? accMap.get(p.accountId) : undefined;
      console.log(
        `${fav}${statusTag} ${pc.bold(pc.white(p.slug.padEnd(24)))} ${p.name} ${pc.dim(
          `[${providers.join(' · ')}]`
        )}${acc ? pc.cyan(` (${acc.label})`) : ''}`
      );
    }
    console.log('');
  });

// ---------------------------------------------------------------------------
// paradise clone <slug>
// ---------------------------------------------------------------------------
program
  .command('clone <slug>')
  .description('Clona o repositório, aplica git config da conta, restaura .env e abre no VS Code')
  .option('--ssh', 'Usar URL SSH (respeitando alias SSH da conta vinculada)')
  .option('--env', 'Restaurar arquivos .env do Cofre E2EE após clonar')
  .option('--install', 'Executar comandos de setup (ou npm install) após clonar')
  .option('--code', 'Abrir no VS Code ao finalizar')
  .option('-y, --yes', 'Não pedir confirmação antes de executar os comandos de setup cadastrados')
  .action(
    async (
      slug: string,
      opts: { ssh?: boolean; env?: boolean; install?: boolean; code?: boolean; yes?: boolean }
    ) => {
      const config = await loadConfig();
      const [projects, accounts] = await Promise.all([fetchProjects(), fetchAccounts()]);
      const project = findProjectByQuery(projects, slug);

      if (!project) {
        console.error(pc.red(`✗ Projeto "${slug}" não encontrado. Rode \`paradise list\`.`));
        process.exit(1);
      }
      if (!project.git) {
        console.error(pc.red(`✗ O projeto "${project.name}" não tem repositório Git vinculado.`));
        process.exit(1);
      }

      const account = project.accountId
        ? accounts.find((a) => a.id === project.accountId)
        : undefined;

      await fs.mkdir(config.workspaceDir, { recursive: true });
      const targetDir = resolveProjectFolder(config.workspaceDir, project);
      const alreadyExists = await existsSyncSafe(targetDir);

      if (alreadyExists) {
        await ensureGitRepo(targetDir);
        console.log(pc.yellow(`→ Pasta já existe em ${targetDir}. Atualizando com git pull...`));
        spawnSync('git', ['pull', '--ff-only'], { cwd: targetDir, stdio: 'inherit' });
      } else {
        const cloneUrl = validateCloneUrl(
          opts.ssh ? getEffectiveSshUrl(project, account) || project.git.cloneUrl : project.git.cloneUrl
        );
        console.log(pc.cyan(`→ Clonando ${project.name} (${cloneUrl}) em ${targetDir}...`));
        const res = spawnSync('git', ['clone', '--', cloneUrl, targetDir], { stdio: 'inherit' });
        if (res.status !== 0) {
          console.error(pc.red('✗ Falha no git clone. Verifique suas credenciais Git/SSH com `paradise doctor`.'));
          process.exit(res.status || 1);
        }
      }

      // Aplica git user.name e user.email da conta vinculada ao projeto
      if (account?.gitName) {
        spawnSync('git', ['config', 'user.name', account.gitName], { cwd: targetDir });
      }
      if (account?.gitEmail) {
        spawnSync('git', ['config', 'user.email', account.gitEmail], { cwd: targetDir });
      }
      if (account?.gitName || account?.gitEmail) {
        console.log(
          pc.green(`✓ Git config local aplicado: ${account.gitName || ''} <${account.gitEmail || ''}>`)
        );
      }

      // Restaura .env se solicitado
      if (opts.env && project.hasEnvVault) {
        const vault = await fetchProjectVault(project.id);
        if (vault) {
          const pass = await promptValidPassphrase(false);
          const decrypted = decryptText(vault.encryptedPayload, pass);
          const parsed = JSON.parse(decrypted) as { files: EnvFileEntry[] };
          for (const f of parsed.files || []) {
            const outPath = await writeEnvFile(targetDir, f.fileName, f.content);
            if (outPath) console.log(pc.green(`✓ Restaurado ${path.basename(outPath)}`));
          }
        }
      }

      // Comandos de setup
      if (opts.install) {
        const fromCloud = !!(project.setupCommands && project.setupCommands.length > 0);
        const cmds = fromCloud
          ? [...project.setupCommands!]
          : (await existsSyncSafe(path.join(targetDir, 'package.json')))
            ? ['npm install']
            : [];

        if (fromCloud) {
          console.log(pc.bold('\nComandos de setup cadastrados no projeto (serão executados no shell):'));
          for (const cmd of cmds) console.log(pc.yellow(`  $ ${cmd}`));
          const ok = opts.yes || (await askConfirm('Executar estes comandos?'));
          if (!ok) {
            console.log(pc.dim('→ Comandos de setup ignorados.'));
            cmds.length = 0;
          }
        }

        for (const cmd of cmds) {
          console.log(pc.cyan(`→ Executando: ${cmd}`));
          spawnSync(cmd, { cwd: targetDir, stdio: 'inherit', shell: true });
        }
      }

      if (opts.code) {
        console.log(pc.cyan('→ Abrindo no VS Code...'));
        spawnSync(process.platform === 'win32' ? 'code.cmd' : 'code', [targetDir], {
          stdio: 'ignore',
        });
      }

      console.log(pc.green(`\n✓ Tudo pronto em ${targetDir}!`));
    }
  );

// ---------------------------------------------------------------------------
// paradise open <slug>
// ---------------------------------------------------------------------------
program
  .command('open <slug>')
  .description('Abre no navegador os painéis do projeto (GitHub/GitLab, Vercel, Firebase, GCP, Produção)')
  .option('--git', 'Abrir repositório GitHub/GitLab')
  .option('--vercel', 'Abrir painel da Vercel')
  .option('--firebase', 'Abrir Firebase Console')
  .option('--gcp', 'Abrir Google Cloud Console')
  .option('--live', 'Abrir URL de produção')
  .option('--all', 'Abrir todos os links disponíveis')
  .action(
    async (
      slug: string,
      opts: {
        git?: boolean;
        vercel?: boolean;
        firebase?: boolean;
        gcp?: boolean;
        live?: boolean;
        all?: boolean;
      }
    ) => {
      const projects = await fetchProjects();
      const project = findProjectByQuery(projects, slug);
      if (!project) {
        console.error(pc.red(`✗ Projeto "${slug}" não encontrado.`));
        process.exit(1);
      }

      const urls: string[] = [];
      const anyFlag = opts.git || opts.vercel || opts.firebase || opts.gcp || opts.live || opts.all;

      if (opts.all || opts.git || !anyFlag) {
        if (project.git?.webUrl) urls.push(project.git.webUrl);
      }
      if (opts.all || opts.vercel) {
        if (project.vercel?.dashboardUrl) urls.push(project.vercel.dashboardUrl);
      }
      if (opts.all || opts.firebase) {
        if (project.firebase?.consoleUrl) urls.push(project.firebase.consoleUrl);
      }
      if (opts.all || opts.gcp) {
        if (project.gcp?.consoleUrl) urls.push(project.gcp.consoleUrl);
      }
      if (opts.all || opts.live) {
        const live = project.vercel?.productionUrl || project.firebase?.hostingUrl;
        if (live) urls.push(live);
      }

      if (urls.length === 0) {
        console.log(pc.yellow('Nenhum link correspondente cadastrado neste projeto.'));
        return;
      }

      for (const u of urls) {
        console.log(pc.cyan('→ Abrindo:'), u);
        openUrlInBrowser(u);
      }
    }
  );

// ---------------------------------------------------------------------------
// paradise env pull | push
// ---------------------------------------------------------------------------
const envCmd = program.command('env').description('Gerencia arquivos .env criptografados E2EE no Cofre');

envCmd
  .command('pull <slug>')
  .description('Baixa e descriptografa os arquivos .env do projeto para a pasta local')
  .option('-d, --dir <path>', 'Pasta destino (padrão: pasta do projeto no workspace ou pasta atual)')
  .action(async (slug: string, opts: { dir?: string }) => {
    const config = await loadConfig();
    const projects = await fetchProjects();
    const project = findProjectByQuery(projects, slug);
    if (!project) {
      console.error(pc.red(`✗ Projeto "${slug}" não encontrado.`));
      process.exit(1);
    }

    const vault = await fetchProjectVault(project.id);
    if (!vault) {
      console.log(pc.yellow(`O projeto "${project.name}" ainda não tem arquivos .env no cofre.`));
      return;
    }

    const pass = await promptValidPassphrase(false);
    const decrypted = decryptText(vault.encryptedPayload, pass);
    const parsed = JSON.parse(decrypted) as { files: EnvFileEntry[] };

    let targetDir = opts.dir;
    if (!targetDir) {
      const defaultDir = resolveProjectFolder(config.workspaceDir, project);
      targetDir = (await existsSyncSafe(defaultDir)) ? defaultDir : process.cwd();
    }

    for (const f of parsed.files || []) {
      const outPath = await writeEnvFile(targetDir, f.fileName, f.content);
      if (outPath) console.log(pc.green(`✓ Restaurado: ${outPath}`));
    }
  });

envCmd
  .command('push <slug> [files...]')
  .description('Criptografa arquivos .env locais e envia para o Cofre E2EE na nuvem')
  .action(async (slug: string, fileArgs: string[]) => {
    const projects = await fetchProjects();
    const project = findProjectByQuery(projects, slug);
    if (!project) {
      console.error(pc.red(`✗ Projeto "${slug}" não encontrado.`));
      process.exit(1);
    }

    const candidates =
      fileArgs.length > 0 ? fileArgs : ['.env', '.env.local', '.env.development', '.env.production'];
    const entries: EnvFileEntry[] = [];
    const now = new Date().toISOString();

    for (const f of candidates) {
      const fullPath = path.resolve(process.cwd(), f);
      if (await existsSyncSafe(fullPath)) {
        if (!ENV_FILE_RE.test(path.basename(f))) {
          console.error(pc.yellow(`⚠ ${f} ignorado: apenas arquivos .env, .env.local, .env.production etc. são aceitos.`));
          continue;
        }
        const content = await fs.readFile(fullPath, 'utf8');
        entries.push({
          fileName: path.basename(f),
          content,
          updatedAt: now,
        });
      }
    }

    if (entries.length === 0) {
      console.error(
        pc.red(
          `✗ Nenhum arquivo .env encontrado na pasta atual (${process.cwd()}). Informe o nome do arquivo, ex: \`paradise env push ${slug} .env\`.`
        )
      );
      process.exit(1);
    }

    const pass = await promptValidPassphrase(true);

    // Mescla com os arquivos já existentes no cofre (os locais têm prioridade)
    const merged = new Map<string, EnvFileEntry>();
    const existingVault = await fetchProjectVault(project.id);
    if (existingVault?.encryptedPayload) {
      let existingFiles: EnvFileEntry[] | null = null;
      try {
        const parsed = JSON.parse(decryptText(existingVault.encryptedPayload, pass)) as { files?: EnvFileEntry[] };
        existingFiles = parsed.files || [];
      } catch {
        existingFiles = null;
      }
      if (existingFiles) {
        for (const e of existingFiles) merged.set(e.fileName, e);
      } else {
        const ok = await askConfirm(
          pc.yellow('⚠ Não foi possível descriptografar o cofre atual com esta senha. Substituir o cofre inteiro?')
        );
        if (!ok) fail('Operação cancelada. O cofre existente não foi alterado.');
      }
    }
    for (const e of entries) merged.set(e.fileName, e);
    const allFiles = [...merged.values()];

    const encryptedPayload = encryptText(JSON.stringify({ files: allFiles }), pass);

    await saveProjectVaultCloud({
      projectId: project.id,
      fileNames: allFiles.map((e) => e.fileName),
      encryptedPayload,
      updatedAt: now,
    });

    await saveProjectCloud(project.id, { hasEnvVault: true, updatedAt: now }, ['hasEnvVault', 'updatedAt']);

    console.log(
      pc.green(
        `✓ ${entries.length} arquivo(s) (${entries.map((e) => e.fileName).join(', ')}) criptografado(s) e enviado(s) para o cofre!`
      )
    );
    if (allFiles.length > entries.length) {
      console.log(pc.dim(`  Cofre agora contém: ${allFiles.map((e) => e.fileName).join(', ')}`));
    }
  });

// ---------------------------------------------------------------------------
// paradise sync
// ---------------------------------------------------------------------------
program
  .command('sync')
  .description('Verifica e atualiza (git pull --ff-only) todos os projetos clonados no workspace')
  .action(async () => {
    const config = await loadConfig();
    const projects = await fetchProjects();

    console.log(pc.bold(`\nSincronizando projetos em ${config.workspaceDir}...\n`));
    let updated = 0;

    for (const p of projects) {
      if (!p.git) continue;
      let dir: string;
      try {
        dir = resolveProjectFolder(config.workspaceDir, p);
      } catch (err) {
        console.log(pc.red(`✗ ${p.slug.padEnd(24)} ${err instanceof Error ? err.message : String(err)}`));
        continue;
      }
      if (!(await existsSyncSafe(dir))) continue;
      if (!(await existsSyncSafe(path.join(dir, '.git')))) {
        console.log(pc.red(`✗ ${p.slug.padEnd(24)} pasta existe mas não é um repositório Git (pulado)`));
        continue;
      }

      const statusOut = spawnSync('git', ['status', '--porcelain'], {
        cwd: dir,
        encoding: 'utf8',
      });

      if (statusOut.stdout && statusOut.stdout.trim().length > 0) {
        console.log(pc.yellow(`⚠ ${p.slug.padEnd(24)} alterações locais não commitadas (pulado)`));
        continue;
      }

      const pull = spawnSync('git', ['pull', '--ff-only'], { cwd: dir, encoding: 'utf8' });
      if (pull.status === 0) {
        const msg = (pull.stdout || '').trim().split('\n').pop() || 'OK';
        console.log(pc.green(`✓ ${p.slug.padEnd(24)} ${pc.dim(msg)}`));
        updated++;
      } else {
        console.log(pc.red(`✗ ${p.slug.padEnd(24)} erro no pull`));
      }
    }

    console.log(pc.dim(`\nConcluído (${updated} projetos verificados).`));
  });

// ---------------------------------------------------------------------------
// paradise db (SQL & PostgreSQL — The Data Forge)
// ---------------------------------------------------------------------------
const dbCmd = program
  .command('db')
  .description('Acesso centralizado a bancos SQL & PostgreSQL (The Data Forge)');

dbCmd
  .command('list')
  .alias('ls')
  .description('Lista todos os bancos SQL/PostgreSQL cadastrados no PARADISE')
  .action(async () => {
    const dbs = await fetchDatabases();
    if (dbs.length === 0) {
      console.log(pc.yellow('Nenhum banco SQL/PostgreSQL cadastrado ainda.'));
      return;
    }
    console.log(pc.bold(`\nTHE DATA FORGE — ${dbs.length} banco(s) cadastrado(s)\n`));
    for (const d of dbs) {
      const envTag =
        d.environment === 'prod' ? pc.red('[PROD]') : pc.cyan(`[${d.environment.toUpperCase()}]`);
      console.log(
        `${envTag.padEnd(16)} ${pc.bold(d.slug.padEnd(22))} ${d.engine.toUpperCase().padEnd(11)} ${pc.dim(
          `${d.host || 'local'}:${d.port || ''} / ${d.databaseName || '-'}`
        )}`
      );
    }
    console.log('');
  });

dbCmd
  .command('connect <slug>')
  .description('Conecta direto no banco via psql / mysql usando a senha do Cofre E2EE')
  .option('--print', 'Apenas exibe o comando sem executar')
  .action(async (slug: string, opts: { print?: boolean }) => {
    const dbs = await fetchDatabases();
    const db = findDatabaseByQuery(dbs, slug);
    if (!db) {
      console.error(pc.red(`✗ Banco "${slug}" não encontrado. Rode \`paradise db list\`.`));
      process.exit(1);
    }

    const host = db.host || 'localhost';
    const user = db.username || (db.engine === 'postgresql' ? 'postgres' : 'root');
    const dbName = db.databaseName || 'postgres';
    if (!isSafeToken(host, DB_HOST_RE)) fail(`Host inválido no cadastro do banco: ${JSON.stringify(host)}`);
    if (!isSafeToken(user, DB_USER_RE)) fail(`Usuário inválido no cadastro do banco: ${JSON.stringify(user)}`);
    if (!isSafeToken(dbName, DB_NAME_RE)) fail(`Nome de banco inválido no cadastro: ${JSON.stringify(dbName)}`);

    if (!opts.print) await confirmProdDatabase(db);

    let password = '';
    if (db.encryptedSecret && !opts.print) {
      const pass = await promptValidPassphrase(false);
      const parsed = JSON.parse(decryptText(db.encryptedSecret, pass)) as { password?: string };
      password = parsed.password || '';
    }

    if (db.engine === 'postgresql') {
      const port = String(parsePort(db.port, 5432));
      const args = ['-h', host, '-p', port, '-U', user, '-d', dbName];
      if (opts.print) {
        console.log(`psql ${args.join(' ')}`);
        return;
      }
      console.log(pc.cyan(`→ Conectando ao PostgreSQL "${db.name}" (${host}:${port}/${dbName})...`));
      const env = { ...process.env };
      if (password) env.PGPASSWORD = password;
      if (db.sslMode) env.PGSSLMODE = db.sslMode;
      spawnSync('psql', args, { stdio: 'inherit', env });
      return;
    }

    if (db.engine === 'mysql' || db.engine === 'mariadb') {
      const port = String(parsePort(db.port, 3306));
      const args = ['-h', host, '-P', port, '-u', user, `--database=${dbName}`];
      if (opts.print) {
        console.log(`mysql ${args.join(' ')}`);
        return;
      }
      console.log(pc.cyan(`→ Conectando ao MySQL "${db.name}" (${host}:${port}/${dbName})...`));
      const env = { ...process.env };
      if (password) env.MYSQL_PWD = password;
      spawnSync('mysql', args, { stdio: 'inherit', env });
      return;
    }

    console.log(pc.yellow(`Engine "${db.engine}" — host: ${host}:${db.port || ''} / db: ${dbName}`));
  });

dbCmd
  .command('tunnel <slug>')
  .description('Abre o túnel SSH configurado para acessar o banco na VM Cloud')
  .action(async (slug: string) => {
    const dbs = await fetchDatabases();
    const db = findDatabaseByQuery(dbs, slug);
    if (!db || !db.sshJumpHost) {
      console.error(pc.red(`✗ Banco "${slug}" não encontrado ou sem SSH Jump Host configurado.`));
      process.exit(1);
    }
    if (!isSafeToken(db.sshJumpHost, SSH_JUMP_HOST_RE)) {
      fail(`SSH Jump Host inválido no cadastro do banco: ${JSON.stringify(db.sshJumpHost)}`);
    }
    const port = parsePort(db.port, 5432);
    await confirmProdDatabase(db);
    console.log(
      pc.cyan(`→ Abrindo túnel SSH localhost:${port} -> ${db.sshJumpHost} (Ctrl+C para encerrar)...`)
    );
    spawnSync('ssh', ['-L', `${port}:127.0.0.1:${port}`, '-N', '--', db.sshJumpHost], { stdio: 'inherit' });
  });

// ---------------------------------------------------------------------------
// paradise vms
// ---------------------------------------------------------------------------
program
  .command('vms')
  .description('Mostra o uso de disco, RAM e alertas ativos das VMs monitoradas pelo servidor Java')
  .option('--server <url>', 'URL do servidor Java Monitor (padrão: http://localhost:8085)')
  .option('--key <apiKey>', 'Chave X-Paradise-Key (opcional; prefira a variável de ambiente PARADISE_API_KEY)')
  .action(async (opts: { server?: string; key?: string }) => {
    const cfg = await loadConfig();
    const serverUrl = (opts.server || cfg.monitorServerUrl || 'http://localhost:8085').replace(/\/+$/, '');
    const apiKey = opts.key || process.env.PARADISE_API_KEY || cfg.monitorApiKey || '';

    if (opts.key) {
      console.error(
        pc.yellow('⚠ --key fica visível no histórico do shell e na lista de processos. Prefira PARADISE_API_KEY.')
      );
    }
    try {
      const parsedUrl = new URL(serverUrl);
      const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(parsedUrl.hostname);
      if (parsedUrl.protocol !== 'https:' && !isLocal) {
        console.error(
          pc.yellow(`⚠ ${serverUrl} não usa HTTPS: a chave e os dados trafegam sem criptografia.`)
        );
      }
    } catch {
      fail(`URL do servidor inválida: ${serverUrl}`);
    }

    const headers: Record<string, string> = {};
    if (apiKey) headers['X-Paradise-Key'] = apiKey;

    const res = await fetch(`${serverUrl}/api/v1/dashboard`, { headers });
    if (!res.ok) {
      throw new Error(`Servidor Java indisponível em ${serverUrl} (HTTP ${res.status}). Rode \`npm run start:java\`.`);
    }

    const data = (await res.json()) as {
      summary: { totalVms: number; criticalVms: number; unackedAlerts: number };
      vms: Array<{
        name: string;
        provider: string;
        status: string;
        maxDiskPercent: number;
        memoryPercent: number;
        disks: Array<{ mount: string; usedPercent: number; freeGb: number; totalGb: number }>;
      }>;
      alerts: Array<{ severity: string; message: string; acknowledged: boolean }>;
    };

    console.log(
      pc.bold(`\nPARADISE VMs Monitor (${serverUrl}) — ${data.summary.totalVms} VM(s) | ${data.summary.criticalVms} crítica(s)\n`)
    );

    if (data.vms.length === 0) {
      console.log(pc.yellow('Nenhuma VM reportando ainda. Rode `npm run agent:once` para testar com esta máquina.'));
      return;
    }

    for (const vm of data.vms) {
      const color =
        vm.status === 'emergency' || vm.status === 'critical'
          ? pc.red
          : vm.status === 'warning'
            ? pc.yellow
            : vm.status === 'offline'
              ? pc.magenta
              : pc.green;

      console.log(
        `${color(`[${vm.status.toUpperCase()}]`.padEnd(12))} ${pc.bold(vm.name.padEnd(28))} Disco max: ${color(
          `${vm.maxDiskPercent.toFixed(1)}%`
        )} | RAM: ${vm.memoryPercent.toFixed(1)}%`
      );
      for (const d of vm.disks) {
        console.log(
          pc.dim(
            `             └─ ${d.mount.padEnd(10)} ${d.usedPercent.toFixed(1)}% usado (${d.freeGb.toFixed(
              1
            )} GB livre de ${d.totalGb.toFixed(1)} GB)`
          )
        );
      }
    }

    const activeAlerts = data.alerts.filter((a) => !a.acknowledged && a.severity !== 'resolved');
    if (activeAlerts.length > 0) {
      console.log(pc.red(pc.bold(`\nAlertas ativos (${activeAlerts.length}):`)));
      for (const a of activeAlerts.slice(0, 5)) {
        console.log(pc.red(`  ! [${a.severity.toUpperCase()}] ${a.message}`));
      }
    }
    console.log('');
  });

// ---------------------------------------------------------------------------
// paradise doctor
// ---------------------------------------------------------------------------
program
  .command('doctor')
  .description('Diagnostica o computador atual (Git, SSH, Node, VS Code, gh, firebase, gcloud)')
  .action(async () => {
    console.log(pc.bold('\nPARADISE Doctor — Diagnóstico do Ambiente\n'));

    const checks: Array<{ name: string; cmd: string; args: string[] }> = [
      { name: 'Git', cmd: 'git', args: ['--version'] },
      { name: 'Node.js', cmd: 'node', args: ['-v'] },
      { name: 'VS Code CLI', cmd: 'code', args: ['--version'] },
      { name: 'GitHub CLI (gh)', cmd: 'gh', args: ['--version'] },
      { name: 'Firebase CLI', cmd: 'firebase', args: ['--version'] },
      { name: 'Google Cloud CLI', cmd: 'gcloud', args: ['--version'] },
    ];

    for (const c of checks) {
      try {
        const out = execSync(`${c.cmd} ${c.args.join(' ')}`, {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        const firstLine = out.trim().split(/\r?\n/)[0].trim();
        console.log(pc.green('✓'), c.name.padEnd(20), pc.dim(firstLine));
      } catch {
        console.log(pc.yellow('○'), c.name.padEnd(20), pc.dim('não encontrado no PATH'));
      }
    }

    // Verifica Git config global
    console.log('');
    for (const key of ['user.name', 'user.email', 'credential.helper']) {
      const res = spawnSync('git', ['config', '--global', key], { encoding: 'utf8' });
      const val = (res.stdout || '').trim();
      console.log(
        val ? pc.green('✓') : pc.yellow('○'),
        `git ${key}`.padEnd(22),
        val ? pc.white(val) : pc.dim('(não definido)')
      );
    }

    // Verifica chaves SSH em ~/.ssh
    const sshDir = path.join(os.homedir(), '.ssh');
    try {
      const entries = await fs.readdir(sshDir);
      const pubs = entries.filter((f) => f.endsWith('.pub'));
      console.log(
        pubs.length > 0 ? pc.green('\n✓ Chaves SSH encontradas:') : pc.yellow('\n○ Nenhuma chave SSH (.pub) em ~/.ssh'),
        pubs.join(', ')
      );
    } catch {
      console.log(pc.yellow('\n○ Pasta ~/.ssh não existe neste computador.'));
    }

    const cfg = await loadConfig();
    console.log(
      cfg.firebaseProjectId
        ? pc.green(`\n✓ PARADISE configurado -> Firebase: ${cfg.firebaseProjectId} (${cfg.email || 'sem login'})`)
        : pc.yellow('\n○ PARADISE CLI não configurado ainda. Rode `paradise init`.')
    );
    console.log('');
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  console.error(pc.red(`Erro: ${err instanceof Error ? err.message : String(err)}`));
  process.exit(1);
});
