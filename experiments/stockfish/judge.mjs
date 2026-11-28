// Language-agnostic judge prototype: drives any UCI engine over stdin/stdout
// and prints a JSON fingerprint. Usage:
//   node uci-judge.mjs <engine-binary> <fens.txt> [--depth=10] [--perft-only] [--no-bench]
// fens.txt: one FEN per line (bench Defaults). Perft suite is built in.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [bin, fenFile, ...flags] = process.argv.slice(2);
const opt = Object.fromEntries(flags.map(f => f.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const DEPTH = Number(opt.depth ?? 10);

// chessprogramming.org "Perft Results" positions with published node counts.
const PERFT = [
  ['startpos', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', [20, 400, 8902, 197281, 4865609]],
  ['kiwipete', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862, 4085603]],
  ['pos3', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238, 674624, 11030083]],
  ['pos4', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467, 422333, 15833292]],
  ['pos5', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379, 2103487]],
  ['pos6', 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10', [46, 2079, 89890, 3894594]],
];

const eng = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
let buf = '', waiters = [];
const onData = d => { buf += d; for (const w of [...waiters]) w(); };
eng.stdout.on('data', onData); eng.stderr.on('data', onData);
const send = s => eng.stdin.write(s + '\n');
const until = re => new Promise(res => {
  const check = () => { const m = buf.match(re); if (m) { const out = buf.slice(0, m.index + m[0].length); buf = buf.slice(m.index + m[0].length); waiters = waiters.filter(w => w !== check); res(out); } };
  waiters.push(check); check();
});
const sync = async () => { send('isready'); return until(/readyok\n/); };

const result = { perft: [], search: [], eval: [], bench: null };
send('uci'); await until(/uciok\n/);
send('setoption name Threads value 1'); send('setoption name Hash value 16'); await sync();

for (const [name, fen, counts] of PERFT) {
  const depth = counts.length;
  send(`position fen ${fen}`); send(`go perft ${depth}`);
  const out = await until(/Nodes searched: (\d+)\n/);
  const nodes = Number(out.match(/Nodes searched: (\d+)/)[1]);
  const divide = [...out.matchAll(/^([a-h][1-8][a-h][1-8][qrbn]?): (\d+)$/gm)].map(m => m[1] + ':' + m[2]).sort();
  result.perft.push({ name, depth, nodes, expected: counts.at(-1), ok: nodes === counts.at(-1), divideMoves: divide.length });
}

if (!opt['perft-only']) {
  const fens = readFileSync(fenFile, 'utf8').split('\n').filter(Boolean);
  for (const fen of fens) {
    send('ucinewgame'); send(`position fen ${fen}`); await sync();
    send('eval');
    const ev = await until(/Final evaluation[^\n]*\n/);
    const raw = ev.match(/NNUE evaluation\s+([+-]?\d+) \(side to move, internal units\)/);
    result.eval.push({ fen, nnueInternal: raw ? Number(raw[1]) : null });
    send(`go depth ${DEPTH}`);
    const out = await until(/bestmove \S+[^\n]*\n/);
    const infos = [...out.matchAll(/^info depth (\d+) .*?score (cp|mate) (-?\d+).*? nodes (\d+).*? pv (.*)$/gm)];
    const last = infos.at(-1);
    result.search.push({ fen, depth: DEPTH, bestmove: out.match(/bestmove (\S+)/)[1], nodes: last ? Number(last[4]) : 0, score: last ? `${last[2]} ${last[3]}` : null, pv: last?.[5] });
  }
  if (!opt['no-bench']) {
    send('bench');
    const out = await until(/Nodes searched\s*:\s*(\d+)\n/);
    result.bench = Number(out.match(/Nodes searched\s*:\s*(\d+)/)[1]);
  }
}
send('quit');
console.log(JSON.stringify(result, null, 1));
