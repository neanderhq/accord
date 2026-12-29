import { nobodyYet } from "@/server/company-setup";
import { getPool } from "@/server/db";
import { json } from "@/server/http";
import { mailConfigured } from "@/server/managed-mail";
import { schedulerConfigured } from "@/server/managed-scheduler";
export const dynamic="force-dynamic";
export async function GET(){
  const configured={database:!!process.env.DATABASE_URL,authSecret:(process.env.BETTER_AUTH_SECRET?.length??0)>=32,authOrigin:!!process.env.BETTER_AUTH_URL,developmentLinks:process.env.NODE_ENV!=="production"&&process.env.DEV_VERIFICATION_LINKS==="1"};
  let databaseState="missing";
  const managedAuth=Boolean(process.env.NEANDER_AUTH_PROJECT_ID&&process.env.NEANDER_AUTH_TENANT_ID&&process.env.NEANDER_AUTH_API_KEY&&process.env.NEANDER_AUTH_DOMAIN);
  if(configured.database)try{const result=await getPool().query("SELECT to_regclass('public.companies') IS NOT NULL AND to_regclass('public.rate_limit') IS NOT NULL AND EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='completion_consistency' AND NOT tgisinternal) AS ready");databaseState=result.rows[0].ready?"reachable_and_migrated":"migration_required";}catch{databaseState="unavailable";}
  // An empty installation starts with its company, not with a sign-in that nobody has.
  const firstCompany=databaseState==="reachable_and_migrated"&&await nobodyYet().catch(()=>false);
  return json({firstCompany,configured:{...configured,managedAuth},databaseState,email:mailConfigured()?"configured":"unconfigured",conversion:"PDF and supported DOCX",scheduler:schedulerConfigured()?"bindings_configured":"unconfigured",webhooks:process.env.WEBHOOK_DISPATCH_ENABLED==="1"?"enabled":"unconfigured",recovery:managedAuth?"managed_auth":"unconfigured"});
}
