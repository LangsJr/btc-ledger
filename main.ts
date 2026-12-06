// BTC Ledger bot (btc-ledger/v1): newline-delimited JSON over stdin/stdout.
// One candle line in, exactly one decision line out, before the next line is
// sent; stdin closes after the last answer and the bot exits. No network, no
// randomness, no files: fully deterministic, so its two graded runs agree on
// every line. Node 22 runs this file as-is (erasable TypeScript, stdlib only).
//
//   echo '{"asset":"ETH","t":1796084100000,"open":"27993967429","high":"27993967429","low":"27993967429","close":"27993967429","volume":"0"}' | node main.ts

import { Strategy } from './src/strategy.ts';

const HOLD = { action: 'hold' } as const;

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and
 * a last line with no newline is yielded too. Each is answered before the
 * next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

const strategy = new Strategy();

for await (const line of stdinLines()) {
  let decision: object = HOLD;
  try {
    const c = JSON.parse(line) as { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
    if (
      c !== null &&
      typeof c === 'object' &&
      typeof c.asset === 'string' &&
      Number.isSafeInteger(c.t) &&
      typeof c.open === 'string' &&
      typeof c.close === 'string' &&
      /^[0-9]{1,20}$/.test(c.open) &&
      /^[0-9]{1,20}$/.test(c.close)
    ) {
      decision = strategy.decide({ asset: c.asset, t: c.t, open: c.open, close: c.close });
    }
  } catch {
    decision = HOLD; // a line it cannot read is answered hold, staying in lockstep
  }
  // Wait for the pipe to take the answer before reading on: one line out per
  // line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decision)}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
