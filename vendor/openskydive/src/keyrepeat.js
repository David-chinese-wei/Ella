// A key pressed `repeat` times (press_key repeat: step video frames, list rows, pages). The native macOS
// helper presses them all in one op (about 10 ms apart) and answers how many it pressed; key() then
// returns that number. Any other executor (Windows, the chatgpt backend, the foreground route) or an
// older helper presses once per call, so the rest are pressed one by one here.
export const MAX_KEY_REPEAT = 200;

export async function pressKey(x, app, key, repeat = 1, signal) {
  if (!(Number.isInteger(repeat) && repeat >= 1 && repeat <= MAX_KEY_REPEAT)) throw new Error(`repeat must be a whole number from 1 to ${MAX_KEY_REPEAT}`);
  if (repeat === 1) { await x.key(app, key); return "pressed"; }
  const r = await x.key(app, key, repeat);
  let done = Number.isInteger(r) && r >= 1 ? Math.min(r, repeat) : 1;
  while (done < repeat) {
    if (signal?.aborted) throw new Error(`interrupted after pressing ${key} ${done} of ${repeat} times`);
    await x.key(app, key);
    done += 1;
  }
  return `pressed ${key} ${repeat} times`;
}
