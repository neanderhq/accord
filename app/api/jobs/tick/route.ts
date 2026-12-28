import { handled,json,boundedBody } from '@/server/http';
import { authenticateTick,runJobs } from '@/server/automation';
import { addMissingCertificates } from '@/server/workflow';
export const dynamic='force-dynamic';
export async function POST(req:Request){return handled(async()=>{authenticateTick(req);await boundedBody(req,1024);const done=await runJobs();return json({...done,certificates:await addMissingCertificates()});});}
