import { CreateScheduleCommand, GetScheduleCommand, SchedulerClient, UpdateScheduleCommand } from "@aws-sdk/client-scheduler";
import { createHash } from "node:crypto";

function bindings() {
  const {AWS_REGION,AWS_SCHEDULER_GROUP,AWS_SCHEDULER_EXECUTION_ROLE_ARN,ACCORD_JOB_FUNCTION_ARN,ACCORD_JOB_SECRET}=process.env;
  if(!AWS_REGION||!AWS_SCHEDULER_GROUP||!AWS_SCHEDULER_EXECUTION_ROLE_ARN||!ACCORD_JOB_FUNCTION_ARN||!ACCORD_JOB_SECRET||ACCORD_JOB_SECRET.length<32)return null;
  return {GroupName:AWS_SCHEDULER_GROUP,Target:{Arn:ACCORD_JOB_FUNCTION_ARN,RoleArn:AWS_SCHEDULER_EXECUTION_ROLE_ARN,Input:JSON.stringify({authorization:ACCORD_JOB_SECRET}),RetryPolicy:{MaximumRetryAttempts:0}}};
}

export function schedulerConfigured(){return Boolean(bindings());}

const schedule={
  Name:"accord-durable-delivery",
  ScheduleExpression:"rate(1 minute)",
  FlexibleTimeWindow:{Mode:"OFF" as const},
  State:"ENABLED" as const,
};

export async function reconcileManagedSchedule(client:Pick<SchedulerClient,"send">) {
  const desired=bindings();
  if(!desired)return;
  const input={...schedule,...desired};
  const key=createHash("sha256").update(JSON.stringify(input)).digest("hex");
  let before;
  try {
    before=await client.send(new GetScheduleCommand({Name:input.Name,GroupName:input.GroupName}),{abortSignal:AbortSignal.timeout(2500)});
  }catch(error){
    if((error as {name?:string}).name!=="ResourceNotFoundException")throw error;
    try {
      await client.send(new CreateScheduleCommand({...input,ClientToken:key}),{abortSignal:AbortSignal.timeout(2500)});
    }catch(conflict){
      if((conflict as {name?:string}).name!=="ConflictException")throw conflict;
      // A concurrently starting replica may already be creating the same schedule.
    }
    return;
  }
  if(before.State!==input.State||before.ScheduleExpression!==input.ScheduleExpression||
    before.Target?.Arn!==input.Target.Arn||before.Target?.RoleArn!==input.Target.RoleArn||
    before.Target?.Input!==input.Target.Input||before.FlexibleTimeWindow?.Mode!=="OFF"||before.Target?.RetryPolicy?.MaximumRetryAttempts!==0){
    await client.send(new UpdateScheduleCommand({...input,ClientToken:key}),{abortSignal:AbortSignal.timeout(2500)});
  }
}

let nextCheck=0;
let pending:Promise<void>|undefined;
export function ensureManagedSchedule() {
  if(pending)return pending;
  if(!schedulerConfigured()||Date.now()<nextCheck)return Promise.resolve();
  const client=new SchedulerClient({maxAttempts:2});
  pending=reconcileManagedSchedule(client).then(()=>{nextCheck=Date.now()+600_000;},error=>{
    nextCheck=Date.now()+30_000;
    console.error("accord_scheduler_reconcile_failed",{name:(error as {name?:string}).name});
  }).finally(()=>{client.destroy();pending=undefined;});
  return pending;
}
