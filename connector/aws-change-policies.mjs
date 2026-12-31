// Production IAM setup. All scoped to this account and fixed approval bucket.
export function policies(account,bucket){
 const boundary='arn:aws:iam::'+account+':policy/TypingMindManagedInventoryBoundary';
 const ledger='arn:aws:s3:::'+bucket;
 const stmt=(Sid,Action,Resource,Condition)=>({Sid,Effect:'Allow',Action,Resource,...(Condition?{Condition}:{})});
 const policy=(...Statement)=>({Version:'2012-10-17',Statement});
 return {
  ledger:policy(stmt('ApprovalRecords',['s3:GetObject','s3:PutObject'],ledger+'/requests/*')),
  operations:policy(
   stmt('CreateBuckets','s3:CreateBucket','arn:aws:s3:::*'),
   stmt('OwnedBucketCORS','s3:PutBucketCORS','arn:aws:s3:::*',{StringEquals:{'aws:ResourceAccount':account}}),
   {Sid:'ProtectApprovalStorage',Effect:'Deny',Action:['s3:CreateBucket','s3:PutBucketCORS'],Resource:ledger},
   stmt('DNSCreateOrReplace','route53:ChangeResourceRecordSets','arn:aws:route53:::hostedzone/*',{'ForAllValues:StringEquals':{'route53:ChangeResourceRecordSetsActions':['CREATE','UPSERT'],'route53:ChangeResourceRecordSetsRecordTypes':['A','AAAA','CNAME','TXT','MX']}}),
   stmt('InstancePower',['ec2:StartInstances','ec2:StopInstances'],'arn:aws:ec2:*:'+account+':instance/*'),
   stmt('InformationalTags','ec2:CreateTags','arn:aws:ec2:*:'+account+':instance/*',{'ForAllValues:StringEquals':{'aws:TagKeys':['TypingMindProject','TypingMindNotes','TypingMindOwner']}})
  ),
  iam:policy(
   stmt('CreateBoundedUser','iam:CreateUser','arn:aws:iam::'+account+':user/typingmind-managed/*',{'ArnEquals':{'iam:PermissionsBoundary':boundary}}),
   stmt('AttachInventoryOnly','iam:AttachUserPolicy','arn:aws:iam::'+account+':user/typingmind-managed/*',{'ArnEquals':{'iam:PolicyARN':boundary}})
  )
 };
}
