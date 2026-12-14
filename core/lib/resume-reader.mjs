import {parentPort, workerData} from 'node:worker_threads';
import {fileHashWithStat} from './io.mjs';

// No directory discovery, policy decisions or writes in a reader. Use the
// identical open-file and path identity checks as the serial fingerprint.
const observations = workerData.map(file => {
 const {hash, stat} = fileHashWithStat(file);
 const {dev, ino, size, mtimeNs, ctimeNs} = stat;
 return {hash, stat:{dev, ino, size, mtimeNs, ctimeNs}};
});
parentPort.postMessage(observations);
