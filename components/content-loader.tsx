import { Skeleton } from "./ui/skeleton";

// `page` holds the workspace placeholders back briefly, so quick answers never flash.
export function ContentLoader({label="Loading page content",page=false}:{label?:string;page?:boolean}){
 return <div className="content-loading" data-page-loader={page?"":undefined} role="status" aria-busy="true">
  <span className="sr-only">{label}</span><div aria-hidden="true" className="content-loading-shapes"><Skeleton className="h-5 w-48"/><Skeleton className="h-4 w-3/4"/><Skeleton className="h-16 w-full"/><Skeleton className="h-16 w-full"/><Skeleton className="h-16 w-full"/></div>
 </div>;
}
