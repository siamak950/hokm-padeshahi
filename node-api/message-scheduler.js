export function createMessageScheduler() {
  const clients = new WeakMap();
  const pending = [];
  let activeReaders = 0;
  let writerActive = false;

  function pump() {
    if (writerActive || pending.length === 0) return;
    if (pending[0].exclusive) {
      if (activeReaders !== 0) return;
      const item = pending.shift();
      writerActive = true;
      Promise.resolve().then(item.task).then(item.resolve, item.reject).finally(() => {
        writerActive = false;
        pump();
      });
      return;
    }
    while (pending.length && !pending[0].exclusive && !writerActive) {
      const item = pending.shift();
      activeReaders++;
      Promise.resolve().then(item.task).then(item.resolve, item.reject).finally(() => {
        activeReaders--;
        pump();
      });
    }
  }

  function schedule(task, exclusive) {
    return new Promise((resolve, reject) => {
      pending.push({ task, exclusive, resolve, reject });
      pump();
    });
  }

  function runMessage(client, task) {
    const previous = clients.get(client) || Promise.resolve();
    const current = schedule(async () => {
      await previous.catch(() => {});
      return task();
    }, false);
    clients.set(client, current.catch(() => {}));
    return current;
  }

  function runExclusive(task) {
    return schedule(task, true);
  }

  return { runMessage, runExclusive };
}
