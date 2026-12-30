"use client";

import { getApps,initializeApp } from "firebase/app";
import { connectAuthEmulator,createUserWithEmailAndPassword,getAuth,inMemoryPersistence,
  sendEmailVerification,sendPasswordResetEmail,setPersistence,signInWithEmailAndPassword,signOut,updatePassword } from "firebase/auth";
import { api,ApiError } from "./client-api";

type PublicAuth={apiKey:string;authDomain:string;projectId:string;tenantId:string;emulatorUrl?:string};

async function staffAuth(){
  const config=await api<PublicAuth>("/api/auth/managed");
  const name=`accord-${config.projectId}`;
  const auth=getAuth(getApps().find(app=>app.name===name)??initializeApp(config,name));
  auth.tenantId=config.tenantId;
  if(config.emulatorUrl&&!auth.emulatorConfig)connectAuthEmulator(auth,config.emulatorUrl,{disableWarnings:true});
  await setPersistence(auth,inMemoryPersistence);
  return auth;
}

export async function staffProof(email:string,password:string,allowRegistration:boolean){
  const auth=await staffAuth();
  try{
    let signed;
    if(allowRegistration){
      try{signed=await createUserWithEmailAndPassword(auth,email,password);}
      catch(error){
        if((error as {code?:string}).code!=="auth/email-already-in-use")throw error;
        signed=await signInWithEmailAndPassword(auth,email,password);
      }
    }else signed=await signInWithEmailAndPassword(auth,email,password);
    if(!signed.user.emailVerified){
      await sendEmailVerification(signed.user);
      return {verificationRequired:true} as const;
    }
    return {idToken:await signed.user.getIdToken()} as const;
  }finally{await signOut(auth);}
}

/** The provider keeps the password. Afterwards the server signs the person out everywhere. */
export async function changeStaffPassword(email:string,current:string,next:string){
  const auth=await staffAuth();
  try{
    const {user}=await signInWithEmailAndPassword(auth,email,current);
    await updatePassword(user,next);
    const idToken=await user.getIdToken(true);
    try{await api("/api/auth/managed/password",{method:"POST",body:JSON.stringify({idToken})});}
    catch{throw new ApiError("Your password was changed, but you may still be signed in elsewhere. Sign out here and sign in with the new password.","SESSIONS_OPEN",0);}
  }finally{await signOut(auth);}
}

export async function recoverStaff(email:string){
  try{await sendPasswordResetEmail(await staffAuth(),email);}
  catch(error){if((error as {code?:string}).code!=="auth/user-not-found")throw error;}
}

export function managedSignInError(error:unknown){
  const code=(error as {code?:string}).code;
  if(code&&["auth/invalid-credential","auth/wrong-password","auth/user-not-found","auth/invalid-email"].includes(code))return "The email or password is wrong. Check both and try again.";
  if(code==="auth/user-disabled")return "This account is turned off. Ask an admin of your workspace for help.";
  if(code==="NO_CONNECTION"||code==="auth/network-request-failed")return "We couldn’t reach the server. Check your connection and try again.";
  if(code==="NO_ANSWER"||code==="REQUEST_TIMEOUT")return "The server’s answer didn’t reach us. Check your connection and try again.";
  if(code==="auth/too-many-requests")return "Too many attempts. Wait a moment before trying again.";
  if(code==="auth/weak-password")return "Choose a longer password.";
  return error instanceof Error&&!code?.startsWith("auth/")?error.message:"Sign-in isn’t available right now. Try again in a few minutes.";
}
