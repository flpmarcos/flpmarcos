// Gera os painéis vivos do perfil: status dos produtos Yoppi (com a nota de segurança dada pelo yoppi-scanner) e
// estatísticas do GitHub. Roda no GitHub Actions a cada 6 horas; nada de serviço de terceiros.
// Uso: GITHUB_TOKEN=... [SCANNER_DIR=caminho/do/yoppi-scanner] node scripts/build-cards.mjs dist
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const OUT = process.argv[2] || 'dist';
const LOGIN = 'flpmarcos';
const FONT = "'Segoe UI', 'Inter', 'Helvetica Neue', Arial, sans-serif";
const MONO = "'JetBrains Mono', 'Cascadia Code', Consolas, monospace";

const PRODUCTS = [
  ['Yoppi', 'yoppi.com.br', '#6366f1'],
  ['Flow', 'flow.yoppi.com.br', '#5b5ef5'],
  ['Gestão', 'gestao.yoppi.com.br', '#0ea5e9'],
  ['Academy', 'academy.yoppi.com.br', '#8b5cf6'],
  ['Health', 'health.yoppi.com.br', '#ef4444'],
  ['Insights', 'insights.yoppi.com.br', '#f59e0b'],
  ['Scanner', 'scanner.yoppi.com.br', '#10b981'],
];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const stamp = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

async function probe(host) {
  const started = performance.now();
  try {
    const res = await fetch(`https://${host}/`, { redirect: 'follow', signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'flpmarcos-profile-status' } });
    await res.body?.cancel();
    return { up: res.status < 500, ms: Math.round(performance.now() - started), code: res.status };
  } catch {
    return { up: false, ms: null, code: null };
  }
}

async function scannerGrade(host) {
  const dir = process.env.SCANNER_DIR;
  if (!dir) return null;
  try {
    const { stdout } = await run(process.execPath, [path.join(dir, 'bin', 'yoppi-scanner.js'), host, '--json'], { cwd: dir, timeout: 180000, maxBuffer: 20e6 });
    const result = JSON.parse(stdout);
    const pq = result.checks.find((c) => c.id === 'post-quantum')?.details?.result;
    return { grade: result.grade, score: result.score, postQuantum: pq === 'confirmed' };
  } catch (error) {
    console.error('scanner:', error.message);
    return null;
  }
}

async function github() {
  const query = `query($login: String!) { user(login: $login) {
    followers { totalCount }
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, first: 100) {
      totalCount
      nodes { stargazerCount languages(first: 8, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } } }
    }
    contributionsCollection { contributionCalendar { totalContributions weeks { contributionDays { contributionCount date } } } }
  } }`;
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `bearer ${process.env.GITHUB_TOKEN}`, 'content-type': 'application/json', 'user-agent': 'flpmarcos-profile' },
    body: JSON.stringify({ query, variables: { login: LOGIN } }),
  });
  const { data, errors } = await res.json();
  if (errors?.length) throw new Error(errors[0].message);
  const user = data.user;
  const days = user.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays);
  let longest = 0;
  let current = 0;
  for (const d of days) {
    current = d.contributionCount > 0 ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  // A sequência atual não quebra só porque hoje ainda não teve contribuição.
  let streak = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].contributionCount > 0) streak++;
    else if (i !== days.length - 1) break;
  }
  const bytes = new Map();
  for (const repo of user.repositories.nodes) {
    for (const edge of repo.languages.edges) {
      const prev = bytes.get(edge.node.name) || { size: 0, color: edge.node.color || '#8b949e' };
      bytes.set(edge.node.name, { size: prev.size + edge.size, color: prev.color });
    }
  }
  const top = [...bytes.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, 6);
  const total = top.reduce((sum, [, l]) => sum + l.size, 0) || 1;
  const languages = top.map(([name, l]) => ({ name, color: l.color, pct: (l.size / total) * 100 }));
  return {
    contributions: user.contributionsCollection.contributionCalendar.totalContributions,
    streak,
    longest,
    repos: user.repositories.totalCount,
    stars: user.repositories.nodes.reduce((s, r) => s + r.stargazerCount, 0),
    followers: user.followers.totalCount,
    languages,
    last30: days.slice(-30).map((d) => d.contributionCount),
  };
}

const frame = (w, h, body, title) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">
  <title>${esc(title)}</title>
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b1022"/><stop offset="1" stop-color="#161c4a"/></linearGradient>
  </defs>
  <style>
    .f { font-family: ${FONT}; } .m { font-family: ${MONO}; }
    .pulse { animation: p 2s ease-in-out infinite; } @keyframes p { 50% { opacity: .3 } }
    .grow { transform-origin: left; animation: g 1.2s ease-out both; } @keyframes g { from { transform: scaleX(0) } }
    .up { animation: u .8s ease-out both; } @keyframes u { from { opacity: 0; transform: translateY(8px) } }
  </style>
  <rect width="${w}" height="${h}" rx="16" fill="url(#bg)" stroke="#30363d"/>
${body}
</svg>
`;

function statusCard(rows, grade) {
  const w = 600;
  const h = 96 + rows.length * 38 + 86;
  const up = rows.filter((r) => r.up).length;
  let body = `  <text class="f" x="28" y="44" font-size="20" font-weight="800" fill="#fff">Yoppi ao vivo</text>
  <text class="f" x="28" y="68" font-size="13" fill="#8b949e">${up} de ${rows.length} no ar · verificado em ${esc(stamp())}</text>\n`;
  rows.forEach((r, i) => {
    const y = 104 + i * 38;
    const color = r.up ? '#3fb950' : '#f85149';
    body += `  <g class="up" style="animation-delay:${i * 0.08}s">
    <rect x="28" y="${y - 22}" width="${w - 56}" height="30" rx="8" fill="#ffffff" fill-opacity=".03"/>
    <rect x="40" y="${y - 13}" width="12" height="12" rx="3" fill="${r.color}"/>
    <text class="f" x="62" y="${y - 2}" font-size="15" font-weight="700" fill="#e6edf3">${esc(r.name)}</text>
    <text class="m" x="160" y="${y - 2}" font-size="13" fill="#8b949e">${esc(r.host)}</text>
    <circle class="pulse" cx="${w - 150}" cy="${y - 7}" r="5" fill="${color}"/>
    <text class="f" x="${w - 138}" y="${y - 2}" font-size="13" fill="${color}">${r.up ? 'no ar' : 'fora'}</text>
    <text class="m" x="${w - 44}" y="${y - 2}" font-size="13" fill="#c9d1d9" text-anchor="end">${r.ms === null ? '—' : `${r.ms} ms`}</text>
  </g>\n`;
  });
  const y = 104 + rows.length * 38 + 14;
  if (grade) {
    const gc = { A: '#3fb950', B: '#7ee787', C: '#d29922', D: '#f0883e', E: '#f85149', F: '#f85149' }[grade.grade] || '#8b949e';
    body += `  <line x1="28" x2="${w - 28}" y1="${y - 8}" y2="${y - 8}" stroke="#30363d"/>
  <rect x="28" y="${y + 4}" width="44" height="44" rx="10" fill="none" stroke="${gc}" stroke-width="2"/>
  <text class="f" x="50" y="${y + 35}" font-size="24" font-weight="800" fill="${gc}" text-anchor="middle">${esc(grade.grade)}</text>
  <text class="f" x="86" y="${y + 22}" font-size="14" font-weight="700" fill="#e6edf3">Segurança de yoppi.com.br: ${grade.score}/100${grade.postQuantum ? ' · pós-quântico ✓' : ''}</text>
  <text class="f" x="86" y="${y + 42}" font-size="12" fill="#8b949e">nota dada pelo yoppi-scanner (open source), rodando dentro deste perfil</text>\n`;
  } else {
    body += `  <text class="f" x="28" y="${y + 30}" font-size="12" fill="#8b949e">Nota de segurança indisponível nesta atualização.</text>\n`;
  }
  return frame(w, h, body, `Yoppi ao vivo: ${up} de ${rows.length} produtos no ar`);
}

function statsCard(s) {
  const w = 600;
  const h = 300;
  const kpis = [
    [s.contributions.toLocaleString('pt-BR'), 'contribuições no ano'],
    [`${s.streak} d`, 'sequência atual'],
    [`${s.longest} d`, 'maior sequência'],
    [String(s.repos), 'repositórios públicos'],
  ];
  let body = `  <text class="f" x="28" y="44" font-size="20" font-weight="800" fill="#fff">GitHub em números</text>
  <text class="f" x="28" y="68" font-size="13" fill="#8b949e">@${LOGIN} · atualizado em ${esc(stamp())}</text>\n`;
  kpis.forEach(([value, label], i) => {
    const x = 28 + i * 140;
    body += `  <g class="up" style="animation-delay:${i * 0.1}s"><text class="f" x="${x}" y="112" font-size="26" font-weight="800" fill="#e6edf3">${esc(value)}</text>
    <text class="f" x="${x}" y="132" font-size="12" fill="#8b949e">${esc(label)}</text></g>\n`;
  });
  // Mini gráfico dos últimos 30 dias
  const max = Math.max(1, ...s.last30);
  s.last30.forEach((v, i) => {
    const bh = Math.max(2, (v / max) * 40);
    body += `  <rect class="grow" x="${28 + i * 18.4}" y="${196 - bh}" width="12" height="${bh}" rx="2" fill="#6366f1" fill-opacity="${v ? 0.45 + (v / max) * 0.55 : 0.15}" style="animation-delay:${i * 0.02}s"/>\n`;
  });
  body += `  <text class="f" x="28" y="214" font-size="11" fill="#8b949e">últimos 30 dias</text>\n`;
  // Barra de linguagens
  let x = 28;
  const barW = w - 56;
  for (const l of s.languages) {
    const lw = (l.pct / 100) * barW;
    body += `  <rect class="grow" x="${x.toFixed(1)}" y="232" width="${Math.max(lw, 1).toFixed(1)}" height="10" fill="${l.color}"/>\n`;
    x += lw;
  }
  s.languages.slice(0, 5).forEach((l, i) => {
    const lx = 28 + i * 112;
    body += `  <circle cx="${lx + 5}" cy="266" r="5" fill="${l.color}"/><text class="f" x="${lx + 15}" y="270" font-size="12" fill="#c9d1d9">${esc(l.name)} ${l.pct.toFixed(0)}%</text>\n`;
  });
  return frame(w, h, body, `GitHub em números: ${s.contributions} contribuições no ano`);
}

await mkdir(OUT, { recursive: true });
const [rows, grade, stats] = await Promise.all([
  Promise.all(PRODUCTS.map(async ([name, host, color]) => ({ name, host, color, ...(await probe(host)) }))),
  scannerGrade('yoppi.com.br'),
  github(),
]);
await writeFile(path.join(OUT, 'yoppi-status.svg'), statusCard(rows, grade));
await writeFile(path.join(OUT, 'github-stats.svg'), statsCard(stats));
console.log(`status: ${rows.filter((r) => r.up).length}/${rows.length} no ar · nota ${grade?.grade ?? '—'} · ${stats.contributions} contribuições`);
