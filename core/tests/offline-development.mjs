import {develop,developFromStockCodex} from '../lib/managed-development.mjs';
import {developWithOfflineAdapters} from './rereview-offline-adapters.mjs';

export {chatReadOnly,orchestrationReceipt} from '../lib/managed-development.mjs';
export {registerOfflineMock} from './rereview-offline-adapters.mjs';

export function runOfflineDevelopment(project,request,{onDispatch,...options}={}){
 return developWithOfflineAdapters((...args)=>{
  onDispatch?.();
  return develop(...args);
 },project,request,options);
}

export function runOfflineStockExchange(project,{verifiedReview=false}={}){
 // This fixture exercises the real file mailbox with synthetic responses.
 return developFromStockCodex(project,{verifiedReview,checkStructure:()=>true,createWorkerHost(){
  throw Error('OFFLINE_STOCK_EXCHANGE_WORKER_UNAVAILABLE');
 }});
}
