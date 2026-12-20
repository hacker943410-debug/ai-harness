const offlineMocks = new WeakSet();

export function registerOfflineMock(host) {
 if (!host || ['discover', 'open', 'turn', 'close'].some(method => typeof host[method] !== 'function'))
  throw Error('REREVIEW_OFFLINE_ADAPTER_INVALID');
 offlineMocks.add(host);
 return host;
}

export function developWithOfflineAdapters(develop, project, request, {primary, worker, ...options} = {}) {
 if (!offlineMocks.has(primary)) throw Error('REREVIEW_OFFLINE_PRIMARY_REQUIRED');
 if (!offlineMocks.has(worker)) throw Error('REREVIEW_OFFLINE_WORKER_REQUIRED');
 return develop(project, request, {checkStructure: () => true, ...options, createHost: () => primary, createWorkerHost: () => worker});
}
