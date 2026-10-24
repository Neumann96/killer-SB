import { Readable } from "node:stream";
import { getRepository } from "@killer-sb/server";
import { generatedCodeFile } from "@killer-sb/server/code-artifacts";
import { getMediaStore } from "@killer-sb/server/media";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 try{
  const {id}=await params,repo=getRepository(),media=await generatedCodeFile(repo,id);
  if(!media)return new Response("Изображение недоступно",{status:410,headers:{"Cache-Control":"no-store"}});
  const stream=await getMediaStore().open(media,0,media.size-1,request.signal);
  return new Response(Readable.toWeb(Readable.from(stream)) as ReadableStream,{headers:{"Content-Type":"image/png","Content-Length":String(media.size),"Content-Disposition":"inline; filename=code.png","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
 }catch{return new Response("Изображение недоступно",{status:410,headers:{"Cache-Control":"no-store"}});}
}
