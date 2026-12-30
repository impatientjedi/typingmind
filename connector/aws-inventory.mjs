import {awsCredentialsProvider} from '@vercel/oidc-aws-credentials-provider';
import {STSClient,GetCallerIdentityCommand} from '@aws-sdk/client-sts';
import {ResourceExplorer2Client,SearchCommand,ListIndexesCommand} from '@aws-sdk/client-resource-explorer-2';
import {S3Client,ListBucketsCommand} from '@aws-sdk/client-s3';
import {EC2Client,DescribeRegionsCommand,DescribeInstancesCommand,DescribeVolumesCommand,DescribeVpcsCommand} from '@aws-sdk/client-ec2';
import {Route53Client,ListHostedZonesCommand} from '@aws-sdk/client-route-53';
import {LambdaClient,ListFunctionsCommand} from '@aws-sdk/client-lambda';
import {RDSClient,DescribeDBInstancesCommand} from '@aws-sdk/client-rds';
import {CloudFrontClient,ListDistributionsCommand} from '@aws-sdk/client-cloudfront';
import {OrganizationsClient,ListAccountsCommand} from '@aws-sdk/client-organizations';
import {IAMClient,ListUsersCommand,ListRolesCommand} from '@aws-sdk/client-iam';

const region={type:'string',pattern:'^[a-z]{2}(?:-[a-z0-9]+)+-[0-9]+$',maxLength:32,description:'AWS region; defaults to us-east-1.'};
const cursor={type:'string',maxLength:4096,description:'Continuation token returned by the same tool.'};
const query={type:'string',maxLength:1024,description:'Resource Explorer query; defaults to *.'};
const schema=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
const tool=(name,description,properties={})=>({name,description,inputSchema:schema(properties)});
const regional={region,cursor};
export const catalog=[
  tool('aws_identity','Identify the authenticated AWS account and IAM role.'),
  tool('aws_regions','List enabled AWS regions.'),
  tool('aws_resource_indexes','List existing Resource Explorer indexes; does not create indexes.',{region,cursor}),
  tool('aws_resource_search','Search an existing Resource Explorer view; coverage depends on indexes and supported resource types.',{region,query,cursor,viewArn:{type:'string',maxLength:512,pattern:'^arn:aws:resource-explorer-2:'}}),
  tool('aws_s3_buckets','List bucket names and metadata, not object contents.',{cursor}),
  tool('aws_ec2_instances','List EC2 instance metadata in a region.',regional),
  tool('aws_ec2_volumes','List EBS volume metadata in a region.',regional),
  tool('aws_vpcs','List VPCs in a region.',regional),
  tool('aws_route53_zones','List hosted DNS zones, not record contents.',{cursor}),
  tool('aws_lambda_functions','List Lambda function metadata only, not code or configuration secrets.',regional),
  tool('aws_rds_instances','List RDS instance metadata in a region.',regional),
  tool('aws_cloudfront_distributions','List CloudFront distribution metadata.',{cursor}),
  tool('aws_organization_accounts','List organization member accounts if permitted; does not assume their roles.',{cursor}),
  tool('aws_iam_users','List IAM user names and ARNs, not credentials.',{cursor}),
  tool('aws_iam_roles','List IAM role names and ARNs, not credentials.',{cursor})
];
const pick=(value,keys)=>Object.fromEntries(keys.filter(k=>value?.[k]!==undefined).map(k=>[k,value[k]]));
const many=(values,keys)=>(values||[]).map(x=>pick(x,keys));
const result=(items,nextCursor)=>({items,nextCursor:nextCursor||null});
export async function inventory(name,args,env,signal,execute) {
  const credentials=execute ? undefined : awsCredentialsProvider({roleArn:env.MCP_AWS_ROLE_ARN});
  const region=args.region||'us-east-1';
  const config={region,credentials,maxAttempts:2};
  const timeout=AbortSignal.any([signal||new AbortController().signal,AbortSignal.timeout(20000)]);
  const send=async(Client,Command,input,global=false)=>{
    if(execute)return execute(Client,Command,input,global?'us-east-1':region);
    const client=new Client(global?{...config,region:'us-east-1'}:config);
    try{return await client.send(new Command(input),{abortSignal:timeout});}finally{client.destroy();}
  };
  const c=args.cursor;
  let x;
  switch(name){
    case 'aws_identity':
      return pick(await send(STSClient,GetCallerIdentityCommand,{},true),['Account','Arn','UserId']);
    case 'aws_regions':
      x=await send(EC2Client,DescribeRegionsCommand,{AllRegions:false},true);
      return result(many(x.Regions,['RegionName','OptInStatus']));
    case 'aws_resource_indexes':
      x=await send(ResourceExplorer2Client,ListIndexesCommand,{NextToken:c,MaxResults:100});
      return result(many(x.Indexes,['Arn','Region','Type']),x.NextToken);
    case 'aws_resource_search':
      x=await send(ResourceExplorer2Client,SearchCommand,{QueryString:args.query||'*',ViewArn:args.viewArn,NextToken:c,MaxResults:100});
      return {...result(many(x.Resources,['Arn','Region','Service','ResourceType','OwningAccountId','LastReportedAt']),x.NextToken),count:x.Count};
    case 'aws_s3_buckets':
      x=await send(S3Client,ListBucketsCommand,{ContinuationToken:c,MaxBuckets:100},true);
      return result(many(x.Buckets,['Name','CreationDate','BucketRegion','BucketArn']),x.ContinuationToken);
    case 'aws_ec2_instances':
      x=await send(EC2Client,DescribeInstancesCommand,{NextToken:c,MaxResults:100});
      return result(many((x.Reservations||[]).flatMap(r=>r.Instances||[]),['InstanceId','InstanceType','State','Placement','VpcId','SubnetId','LaunchTime','Architecture']),x.NextToken);
    case 'aws_ec2_volumes':
      x=await send(EC2Client,DescribeVolumesCommand,{NextToken:c,MaxResults:100});
      return result(many(x.Volumes,['VolumeId','Size','State','AvailabilityZone','VolumeType','Encrypted','CreateTime']),x.NextToken);
    case 'aws_vpcs':
      x=await send(EC2Client,DescribeVpcsCommand,{NextToken:c,MaxResults:100});
      return result(many(x.Vpcs,['VpcId','State','CidrBlock','IsDefault','OwnerId']),x.NextToken);
    case 'aws_route53_zones':
      x=await send(Route53Client,ListHostedZonesCommand,{Marker:c,MaxItems:'100'},true);
      return result(many(x.HostedZones,['Id','Name','ResourceRecordSetCount']),x.NextMarker);
    case 'aws_lambda_functions':
      x=await send(LambdaClient,ListFunctionsCommand,{Marker:c,MaxItems:50});
      return result(many(x.Functions,['FunctionName','FunctionArn','Runtime','LastModified','MemorySize','Architectures']),x.NextMarker);
    case 'aws_rds_instances':
      x=await send(RDSClient,DescribeDBInstancesCommand,{Marker:c,MaxRecords:100});
      return result(many(x.DBInstances,['DBInstanceIdentifier','DBInstanceArn','DBInstanceClass','Engine','EngineVersion','DBInstanceStatus','AvailabilityZone','StorageEncrypted']),x.Marker);
    case 'aws_cloudfront_distributions':
      x=await send(CloudFrontClient,ListDistributionsCommand,{Marker:c,MaxItems:100},true);
      return result(many(x.DistributionList?.Items,['Id','ARN','Status','DomainName','Enabled','LastModifiedTime']),x.DistributionList?.NextMarker);
    case 'aws_organization_accounts':
      x=await send(OrganizationsClient,ListAccountsCommand,{NextToken:c,MaxResults:20},true);
      return result(many(x.Accounts,['Id','Arn','Name','State','Status']),x.NextToken);
    case 'aws_iam_users':
      x=await send(IAMClient,ListUsersCommand,{Marker:c,MaxItems:100},true);
      return result(many(x.Users,['UserName','UserId','Arn','CreateDate']),x.Marker);
    case 'aws_iam_roles':
      x=await send(IAMClient,ListRolesCommand,{Marker:c,MaxItems:100},true);
      return result(many(x.Roles,['RoleName','RoleId','Arn','CreateDate']),x.Marker);
    default:throw Error('Forbidden tool');
  }
}
