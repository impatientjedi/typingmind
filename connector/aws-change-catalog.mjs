import {awsCredentialsProvider} from '@vercel/oidc-aws-credentials-provider';
import {S3Client,CreateBucketCommand,PutBucketCorsCommand,ListBucketsCommand} from '@aws-sdk/client-s3';
import {Route53Client,ChangeResourceRecordSetsCommand} from '@aws-sdk/client-route-53';
import {EC2Client,StartInstancesCommand,StopInstancesCommand,CreateTagsCommand} from '@aws-sdk/client-ec2';
import {IAMClient,CreateUserCommand,AttachUserPolicyCommand} from '@aws-sdk/client-iam';
const str=(maxLength,pattern)=>({type:'string',maxLength,...(pattern?{pattern}:{})});
const enumOf=(...values)=>({type:'string',enum:values,maxLength:Math.max(...values.map(v=>v.length))});
const bucket=str(63,'^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$');
const region=str(32,'^[a-z]{2}(?:-[a-z0-9]+)+-[0-9]+$');
const instance=str(32,'^i-[a-f0-9]{8,17}$');
const user=str(64,'^[a-zA-Z0-9+=,.@_-]{1,64}$');
const spec=(name,description,properties,required=Object.keys(properties))=>({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false}});
export const operations=[
 spec('aws_propose_create_bucket','Propose creating a private S3 bucket; requires separate owner approval.',{bucket,region}),
 spec('aws_propose_bucket_cors','Propose replacing an owned bucket CORS configuration with one HTTPS origin and GET/HEAD only. Requires approval.',{bucket,region,origin:str(250,'^https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?$')}),
 spec('aws_propose_dns_record','Propose creating or replacing a single DNS record; no deletion. Requires approval.',{zoneId:str(64,'^Z[A-Z0-9]+$'),name:str(253,'^[a-zA-Z0-9_.-]+$'),type:enumOf('A','AAAA','CNAME','TXT','MX'),value:str(1024),ttl:{type:'integer',minimum:60,maximum:86400},action:enumOf('CREATE','UPSERT')}),
 spec('aws_propose_instance_power','Propose starting or stopping one EC2 instance. Requires approval; may incur compute charges or downtime.',{region,instanceId:instance,action:enumOf('start','stop')}),
 spec('aws_propose_ec2_tag','Propose setting an informational EC2 inventory tag; requires approval.',{region,instanceId:instance,key:enumOf('TypingMindProject','TypingMindNotes','TypingMindOwner'),value:str(128)}),
];
export const iam=[
 spec('aws_propose_restricted_user','Propose creating a user under /typingmind-managed/ with the fixed inventory permissions boundary and no credentials. Requires approval.',{userName:user}),
 spec('aws_propose_inventory_policy','Propose attaching only the fixed inventory managed policy to a TypingMind-managed user. Requires approval.',{userName:user})
];
export const catalogFor=kind=>kind==='operations'?operations:kind==='iam'?iam:[];
export function validate(schema,args){
 if(!args||typeof args!=='object'||Array.isArray(args))return false;
 return Object.keys(args).every(k=>{
  const p=Object.hasOwn(schema.properties,k)&&schema.properties[k],v=args[k];
  if(!p)return false;
  if(p.type==='integer')return Number.isSafeInteger(v)&&v>=p.minimum&&v<=p.maximum;
  return typeof v==='string'&&v.length>0&&v.length<=p.maxLength&&!/[\x00-\x1f\x7f]/.test(v)&&(!p.enum||p.enum.includes(v))&&(!p.pattern||new RegExp(p.pattern).test(v));
 })&&schema.required.every(k=>Object.hasOwn(args,k));
}
export const roleArn=(kind,env)=>env[kind==='operations'?'MCP_AWS_OPERATIONS_ROLE_ARN':'MCP_AWS_IAM_ROLE_ARN'];
export const accountOf=arn=>/^arn:aws:iam::(\d{12}):role\/[\w+=,.@/-]+$/.exec(arn||'')?.[1];
export function plan(kind,name,args,env){
 const tool=catalogFor(kind).find(t=>t.name===name);
 if(!tool||!validate(tool.inputSchema,args))throw Error('Invalid operation or parameters');
 const account=accountOf(roleArn(kind,env));
 if(!account)throw Error('Role not configured');
 const boundary='arn:aws:iam::'+account+':policy/TypingMindManagedInventoryBoundary';
 const base={account,kind,name,args:{...args},roleArn:roleArn(kind,env)};
 let details;
 switch(name){
 case 'aws_propose_create_bucket':
  if(args.bucket===env.MCP_APPROVAL_BUCKET)throw Error('Protected approval storage');
  details={service:'S3',operation:'CreateBucket',region:args.region,parameters:{Bucket:args.bucket,...(args.region==='us-east-1'?{}:{CreateBucketConfiguration:{LocationConstraint:args.region}})},impact:'Creates a private bucket; storage and requests may incur charges.'};break;
 case 'aws_propose_bucket_cors':
  if(args.bucket===env.MCP_APPROVAL_BUCKET)throw Error('Protected approval storage');
  details={service:'S3',operation:'PutBucketCors',region:args.region,parameters:{Bucket:args.bucket,ExpectedBucketOwner:account,CORSConfiguration:{CORSRules:[{AllowedOrigins:[args.origin],AllowedMethods:['GET','HEAD'],AllowedHeaders:[],MaxAgeSeconds:300}]}},impact:'Replaces the entire existing CORS configuration; grants no S3 access.'};break;
 case 'aws_propose_dns_record':
  details={service:'Route53',operation:'ChangeResourceRecordSets',region:'us-east-1',parameters:{HostedZoneId:args.zoneId,ChangeBatch:{Changes:[{Action:args.action,ResourceRecordSet:{Name:args.name,Type:args.type,TTL:args.ttl,ResourceRecords:[{Value:args.value}]}}]}},impact:'Changes DNS; UPSERT replaces the simple record set and may disrupt service.'};break;
 case 'aws_propose_instance_power':
  details={service:'EC2',operation:args.action==='start'?'StartInstances':'StopInstances',region:args.region,parameters:{InstanceIds:[args.instanceId]},impact:'Starting may incur charges; stopping causes downtime.'};break;
 case 'aws_propose_ec2_tag':
  details={service:'EC2',operation:'CreateTags',region:args.region,parameters:{Resources:[args.instanceId],Tags:[{Key:args.key,Value:args.value}]},impact:'Sets or overwrites one informational tag.'};break;
 case 'aws_propose_restricted_user':
  details={service:'IAM',operation:'CreateUser',region:'us-east-1',parameters:{UserName:args.userName,Path:'/typingmind-managed/',PermissionsBoundary:boundary},impact:'Creates a user without credentials or attached permissions; fixed maximum inventory permissions.'};break;
 case 'aws_propose_inventory_policy':
  details={service:'IAM',operation:'AttachUserPolicy',region:'us-east-1',parameters:{UserName:args.userName,PolicyArn:boundary},targetPath:'/typingmind-managed/',impact:'Attaches the fixed inventory-only policy; IAM restricts target path.'};break;
 default:throw Error('Unknown operation');
 }
 return {...base,...details};
}
const dispatch={CreateBucket:[S3Client,CreateBucketCommand],PutBucketCors:[S3Client,PutBucketCorsCommand],ChangeResourceRecordSets:[Route53Client,ChangeResourceRecordSetsCommand],StartInstances:[EC2Client,StartInstancesCommand],StopInstances:[EC2Client,StopInstancesCommand],CreateTags:[EC2Client,CreateTagsCommand],CreateUser:[IAMClient,CreateUserCommand],AttachUserPolicy:[IAMClient,AttachUserPolicyCommand]};
export async function executePlan(p,env,signal){
 if(p.operation==='CreateBucket'){
  // us-east-1 treats CreateBucket on an existing owned bucket specially. Never knowingly re-create.
  if(accountOf(env.MCP_AWS_ROLE_ARN)!==p.account)throw Error('Inventory role account mismatch');
  const read=new S3Client({region:'us-east-1',credentials:awsCredentialsProvider({roleArn:env.MCP_AWS_ROLE_ARN}),maxAttempts:1});
  try{
   let cursor;let pages=0;
   do{
    if(++pages>100)throw Error('Inventory incomplete');
    const result=await read.send(new ListBucketsCommand({MaxBuckets:100,ContinuationToken:cursor}),{abortSignal:AbortSignal.timeout(10000)});
    if((result.Buckets||[]).some(b=>b.Name===p.args.bucket))throw Error('Bucket already exists');
    cursor=result.ContinuationToken;
   }while(cursor);
  }finally{read.destroy();}
 }
 const [Client,Command]=dispatch[p.operation]||[];
 if(!Client)throw Error('Invalid dispatch');
 const c=new Client({region:p.region,credentials:awsCredentialsProvider({roleArn:p.roleArn}),maxAttempts:1});
 try{
  const r=await c.send(new Command(p.parameters),{abortSignal:AbortSignal.any([signal||new AbortController().signal,AbortSignal.timeout(20000)])});
  return {requestId:r.$metadata?.requestId||null,changeId:r.ChangeInfo?.Id||null};
 }finally{c.destroy();}
}
