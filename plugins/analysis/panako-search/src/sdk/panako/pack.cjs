const path=require('node:path'),fs=require('node:fs/promises')
const {folder,pack}=require('../../desktop/packages/archive.cjs')
const source=path.resolve(__dirname,'../packages/panako-search')
async function build(){
 const bytes=await pack(await folder(source))
 await fs.writeFile(source+'.zip',bytes)
 console.log(source+'.zip',bytes.length,'bytes')
}
build().catch(e=>{console.error(e);process.exitCode=1})
