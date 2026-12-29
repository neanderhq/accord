import type { ComponentProps } from "react";

// One plain sentence. When it names the right address of the app, that address is a link to the same page there.
export function AuthMessage({kind="error",children,...props}:Omit<ComponentProps<"p">,"children">&{kind?:"error"|"notice";children:string}){
  const [before,address,after]=children.split(/(https?:\/\/\S*[^\s.,])/);
  return <p data-auth-message={kind} role={kind==="error"?"alert":"status"} {...props}>{before}{address&&<a href={address+window.location.pathname+window.location.search}>{address}</a>}{after}</p>;
}
