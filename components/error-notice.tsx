import { TriangleAlert } from "lucide-react";
import { Alert,AlertDescription,AlertTitle } from "./ui/alert";

export function ErrorNotice({error}:{error:Error|string|null}){return error?<Alert variant="destructive"><TriangleAlert/><AlertTitle>Action needed</AlertTitle><AlertDescription>{typeof error==="string"?error:error.message}</AlertDescription></Alert>:null;}
