/**
 * Re-executing a rollup is CPU work on Node's single thread: a few thousand batches can hold the
 * event loop for a minute, and every other visitor waits (or the proxy resets them). Long loops
 * call `await breathe()` each iteration; it hands the loop back at most every ~15 ms of work, so
 * pages and API calls keep answering while a sweep runs.
 */
let last = Date.now();

export async function breathe(budgetMs = 15): Promise<void> {
  if (Date.now() - last < budgetMs) return;
  await new Promise<void>((r) => setImmediate(r));
  last = Date.now();
}
