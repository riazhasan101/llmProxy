/**
 * Pass a stream through, but give up if no answer text has started within `ms`.
 *
 * The caller decides what counts as started, because a provider can send
 * headers, role chunks or hidden reasoning long before the first visible word.
 * Once started, the stream runs at its own pace. The error text contains
 * "timeout", so the proxy treats it like any other provider timeout.
 */
export async function* withFirstAnswerDeadline<T>(
  gen: AsyncGenerator<T>,
  ms: number,
  started: () => boolean,
): AsyncGenerator<T> {
  const deadline = Date.now() + ms;
  let abandoned = false;
  try {
    for (;;) {
      if (started()) {
        yield* gen;
        return;
      }
      const next = gen.next();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const result = await Promise.race([
        next,
        new Promise<'late'>(resolve => { timer = setTimeout(() => resolve('late'), Math.max(0, deadline - Date.now())); }),
      ]).finally(() => clearTimeout(timer));
      if (result === 'late') {
        abandoned = true;
        // The upstream call may still fail later; nobody is listening any more.
        next.catch(() => { /* abandoned */ });
        throw new Error(`no answer within ${ms}ms (timeout)`);
      }
      if (result.done) return;
      yield result.value;
    }
  } finally {
    // Not awaited: on an abandoned stream this only settles once the pending
    // read does.
    const closing = gen.return(undefined);
    if (abandoned) closing.catch(() => { /* abandoned */ });
    else await closing;
  }
}
