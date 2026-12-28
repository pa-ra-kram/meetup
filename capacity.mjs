// Share one FIFO across profiles. Waiting jobs own no provider process.
export function limited(run, limit = 2) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 8) throw Error('Invalid concurrency');
  let active = 0;
  const queue = [];
  function next() {
    while (active < limit && queue.length) {
      active++;
      queue.shift()();
    }
  }
  return async function (...args) {
    const signal = args[4];
    signal.throwIfAborted();
    if (active >= limit) args[6]?.activity?.('Queued for an available provider slot');
    await new Promise((resolve, reject) => {
      function start() {
        signal.removeEventListener('abort', cancel);
        resolve();
      }
      function cancel() {
        const i = queue.indexOf(start);
        if (i !== -1) queue.splice(i, 1);
        reject(Error('Stopped'));
      }
      queue.push(start);
      signal.addEventListener('abort', cancel, { once: true });
      next();
    });
    try {
      signal.throwIfAborted();
      return await run(...args);
    } finally {
      active--;
      next();
    }
  };
}
