import {connectHub,hubDestination} from './control-hub.mjs';
import {createBDHandler,bdDestinations} from './brilliant-directories.mjs';
import {createChangeHandler,pathFor} from './aws-approval.mjs';
import {createHandler as github} from './github.mjs';
import {createAWSHandler,awsDestination,parseRequest} from './aws-gateway.mjs';

// A fixed registry, not a generic HTTP proxy or command runner.
// The legacy GitHub adapter retains its original production-only policy.
export function createRouter(route,env=process.env,hubSend=fetch) {
  const gh=github(route,env);
  const aws=createAWSHandler(route,env);
  return async req=>{
    if(route==='ping')return env.VERCEL_ENV==='preview'?aws(req):gh(req);
    if(req.method==='POST'){
      try{
        // Parse a bounded clone for routing; the provider validates its own request.
        const body=await parseRequest(req.clone());
        if(body?.url===hubDestination)return connectHub(req,body,env,hubSend);
        if(bdDestinations.has(body?.url))return createBDHandler(env)(req);
        if(body?.url===awsDestination(req))return aws(req);
        for(const kind of ['operations','iam'])if(body?.url===new URL(req.url).origin+pathFor(kind))return createChangeHandler(kind,'connect',env)(req);
      }catch{
        return new Response(JSON.stringify({userMessage:'Invalid or oversized connector request.'}),{status:400,headers:{'content-type':'application/json','cache-control':'no-store'}});
      }
    }
    return gh(req);
  };
}
