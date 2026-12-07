import { decode, toUint8Array } from "js-base64";

/** Decode snapshots on web and on native clients whose TextDecoder only supports UTF-8. */
export function decodeArtifactText(base64:string):string {
  const [first,second]=toUint8Array(base64.slice(0,4));
  const little=first===0xff && second===0xfe;
  if (!little && !(first===0xfe && second===0xff)) return decode(base64).replace(/^\uFEFF/,"");

  const bytes=toUint8Array(base64);
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const parts:string[]=[];
  for (let offset=2; offset+1<bytes.length;) {
    const units=new Uint16Array(Math.min(8192,Math.floor((bytes.length-offset)/2)));
    for (let i=0;i<units.length;i++,offset+=2) units[i]=view.getUint16(offset,little);
    parts.push(String.fromCharCode(...units));
  }
  if (bytes.length%2) parts.push("\uFFFD");
  return parts.join("");
}
