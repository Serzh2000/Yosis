// @ts-check
/**
 * @typedef {Awaited<ReturnType<import('./worker-ipc.mjs').loadYosys>>} RunYosys
 */

// What keeps Yosys' SystemVerilog front end off threads. The WASM build cannot start a thread,
// and `read_slang` makes a pool of them for parsing unless it is told otherwise: it has to be
// called as `read_slang --threads 1`. The option exists only where slang was compiled with
// threads, so the build is asked for it once and the answer is kept for that Yosys.

/** @type {WeakMap<RunYosys, Promise<string>>} */
const answers = new WeakMap();

/**
 * @param {RunYosys} runYosys
 * @returns {Promise<string>} `--threads 1 `, or nothing for a build without the option
 */
export function slangThreads(runYosys) {
  let answer = answers.get(runYosys);
  if (!answer)
    answers.set(
      runYosys,
      (answer = (async () => {
        const decoder = new TextDecoder();
        let text = '';
        const take = (/** @type {Uint8Array | null} */ chunk) => {
          if (chunk) text += decoder.decode(chunk, { stream: true });
        };
        try {
          await runYosys(
            ['-p', 'help read_slang'],
            {},
            {
              stdout: take,
              stderr: take,
              decodeASCII: true,
              fetchProgress: () => {},
            },
          );
        } catch {
          // Every published build needs the option; without an answer it is safer to pass it.
          return '--threads 1 ';
        }
        return /--threads/.test(text) ? '--threads 1 ' : '';
      })()),
    );
  return answer;
}
