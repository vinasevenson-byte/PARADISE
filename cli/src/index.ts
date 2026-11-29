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
import { askSecret, askText } from './prompt.js';
import type { AccountProfile, EnvFileEntry, Project } from './types.js';

function existsSyncSafe(target: string): Promise<boolean> {
  return fs
    .access(target)
    .then(() => true)
    .catch(() => false);
}

function openUrlInBrowser(url: string): void {
  const platform = process.platform;
  if (platform === 'win32') {
    spawnSync('cmd', ['/c', 'start', '', url], { stdio: 'ignore' });
  } else if (platform === 'darwin') {
    spawnSync('open', [url], { stdio: 'ignore' });
  } else {
    spawnSync('xdg-open', [url], { stdio: 'ignore' });
  }
}

function getEffectiveSshUrl(project: Project, account?: AccountProfile): string | undefined {
  const ssh = project.git?.sshUrl;
  if (!ssh) return undefined;
  if (account?.sshHostAlias) {
    return ssh.replace(/^git@[^:]+:/, `git@${account.sshHostAlias}:`);
  }
  return ssh;
}

function findProjectByQuery(projects: Project[], query: string): Project | undefined {
  const q = query.toLowerCase();
  return (
    projects.find((p) => p.slug.toLowerCase() === q) ||
    projects.find((p) => p.name.toLowerCase() === q) ||
    projects.find((p) => p.git?.repo.toLowerCase() === q) ||
    projects.find((p) => p.slug.toLowerCase().includes(q) || p.name.toLowerCase().includes(q))
  );
}

function resolveProjectFolder(workspaceDir: string, project: Project): string {
  const folder = project.localFolderName || project.git?.repo || project.slug;
  return path.join(workspaceDir, folder);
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
  const now = new Date().toISOString();
  await saveUserProfileCloud({
    ...(profile || { createdAt: now }),
    vaultVersion: 1,
    vaultVerifier: createVaultVerifier(passphrase),
    updatedAt: now,
  });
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
      const targetDir = resolveProjectFolder(config.workspaceDir, p);
      const isLocal = await existsSyncSafe(targetDir);
      const statusTag = isLocal ? pc.green('[CLONADO]') : pc.dim('[NUVEM]  ');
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
  .action(
    async (
      slug: string,
      opts: { ssh?: boolean; env?: boolean; install?: boolean; code?: boolean }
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
        console.log(pc.yellow(`→ Pasta já existe em ${targetDir}. Atualizando com git pull...`));
        spawnSync('git', ['pull', '--ff-only'], { cwd: targetDir, stdio: 'inherit' });
      } else {
        const cloneUrl = opts.ssh
          ? getEffectiveSshUrl(project, account) || project.git.cloneUrl
          : project.git.cloneUrl;
        console.log(pc.cyan(`→ Clonando ${project.name} (${cloneUrl}) em ${targetDir}...`));
        const res = spawnSync('git', ['clone', cloneUrl, targetDir], { stdio: 'inherit' });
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
            const safeName = path.basename(f.fileName);
            await fs.writeFile(path.join(targetDir, safeName), f.content, 'utf8');
            console.log(pc.green(`✓ Restaurado ${safeName}`));
          }
        }
      }

      // Comandos de setup
      if (opts.install) {
        const cmds =
          project.setupCommands && project.setupCommands.length > 0
            ? project.setupCommands
            : (await existsSyncSafe(path.join(targetDir, 'package.json')))
              ? ['npm install']
              : [];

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

    const defaultDir = resolveProjectFolder(config.workspaceDir, project);
    const targetDir = opts.dir || ((await existsSyncSafe(defaultDir)) ? defaultDir : process.cwd());

    for (const f of parsed.files || []) {
      const safeName = path.basename(f.fileName);
      const outPath = path.join(targetDir, safeName);
      await fs.writeFile(outPath, f.content, 'utf8');
      console.log(pc.green(`✓ Restaurado: ${outPath}`));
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
    const encryptedPayload = encryptText(JSON.stringify({ files: entries }), pass);

    await saveProjectVaultCloud({
      projectId: project.id,
      fileNames: entries.map((e) => e.fileName),
      encryptedPayload,
      updatedAt: now,
    });

    await saveProjectCloud({
      ...project,
      hasEnvVault: true,
      updatedAt: now,
    });

    console.log(
      pc.green(
        `✓ ${entries.length} arquivo(s) (${entries.map((e) => e.fileName).join(', ')}) criptografado(s) e enviado(s) para o cofre!`
      )
    );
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
      const dir = resolveProjectFolder(config.workspaceDir, p);
      if (!(await existsSyncSafe(path.join(dir, '.git')))) continue;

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
    const q = slug.toLowerCase();
    const db = dbs.find((d) => d.slug.toLowerCase() === q || d.name.toLowerCase().includes(q));
    if (!db) {
      console.error(pc.red(`✗ Banco "${slug}" não encontrado. Rode \`paradise db list\`.`));
      process.exit(1);
    }

    let password = '';
    if (db.encryptedSecret && !opts.print) {
      const pass = await promptValidPassphrase(false);
      const parsed = JSON.parse(decryptText(db.encryptedSecret, pass)) as { password?: string };
      password = parsed.password || '';
    }

    const host = db.host || 'localhost';
    const user = db.username || (db.engine === 'postgresql' ? 'postgres' : 'root');
    const dbName = db.databaseName || 'postgres';

    if (db.engine === 'postgresql') {
      const port = String(db.port || 5432);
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
      const port = String(db.port || 3306);
      const args = ['-h', host, '-P', port, '-u', user, dbName];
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
    const q = slug.toLowerCase();
    const db = dbs.find((d) => d.slug.toLowerCase() === q || d.name.toLowerCase().includes(q));
    if (!db || !db.sshJumpHost) {
      console.error(pc.red(`✗ Banco "${slug}" não encontrado ou sem SSH Jump Host configurado.`));
      process.exit(1);
    }
    const port = db.port || 5432;
    console.log(
      pc.cyan(`→ Abrindo túnel SSH localhost:${port} -> ${db.sshJumpHost} (Ctrl+C para encerrar)...`)
    );
    spawnSync('ssh', ['-L', `${port}:127.0.0.1:${port}`, db.sshJumpHost, '-N'], { stdio: 'inherit' });
  });

// ---------------------------------------------------------------------------
// paradise vms
// ---------------------------------------------------------------------------
program
  .command('vms')
  .description('Mostra o uso de disco, RAM e alertas ativos das VMs monitoradas pelo servidor Java')
  .option('--server <url>', 'URL do servidor Java Monitor (padrão: http://localhost:8085)')
  .option('--key <apiKey>', 'Chave X-Paradise-Key (opcional)')
  .action(async (opts: { server?: string; key?: string }) => {
    const cfg = await loadConfig();
    const serverUrl = (opts.server || cfg.monitorServerUrl || 'http://localhost:8085').replace(/\/+$/, '');
    const apiKey = opts.key || cfg.monitorApiKey || '';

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
