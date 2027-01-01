// Build outside the distributable dock. No source checkout is needed at run time.
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process')
const root=path.resolve(__dirname,'../..')
const rev='09afa5fab0383c0cbb2c84b84411c37def0a7e58'
const runtime=path.join(root,'runtime/panako')
const src=path.resolve(process.argv[2]||path.join(root,'.runs/panako-'+rev))
const homes=[process.env.JAVA_HOME,'C:\\Program Files\\Android\\Android Studio\\jbr'].filter(Boolean)
const home=homes.find(h=>fs.existsSync(path.join(h,'bin/javac.exe')))
const env=home?{...process.env,JAVA_HOME:home,Path:path.join(home,'bin')+';'+process.env.Path}:process.env
const run=(cmd,args,cwd=root)=>execFileSync(cmd,args,{cwd,env,stdio:'inherit',windowsHide:true})
if(!fs.existsSync(src)){
 run('git',['init',src])
 run('git',['fetch','--depth=1','https://github.com/JorenSix/Panako.git',rev],src)
 run('git',['checkout','--detach',rev],src)
}
if(execFileSync('git',['rev-parse','HEAD'],{cwd:src,encoding:'utf8'}).trim()!==rev)throw Error('Panako のリビジョンが異なります')
run('git',['diff','--exit-code','HEAD','--','src/main','build.gradle','gradle','gradlew.bat','settings.gradle'],src)
run('cmd.exe',['/d','/c','gradlew.bat --no-daemon --max-workers=4 shadowJar'],src)
fs.mkdirSync(runtime,{recursive:true})
const jar=path.join(runtime,'panako.jar')
fs.copyFileSync(path.join(src,'build/libs/panako-2.1-all.jar'),jar)
fs.copyFileSync(path.join(src,'license.txt'),path.join(runtime,'Panako-license.txt'))
const file='PanakoStorageKV.java'
const kv=fs.readFileSync(path.join(src,'src/main/java/be/panako/strategy/panako/storage',file),'utf8')
const patched=kv.replace('.setMapSize(1024l * 1024l * 1024l * 1024l)','.setMapSize(Long.getLong("vj.bytes",268435456L))')
if(kv===patched)throw Error('Panako の容量設定を確認してください')
fs.writeFileSync(path.join(runtime,file),patched)
run(home?path.join(home,'bin/javac.exe'):'javac',['-encoding','UTF-8','--release','17','-cp',jar,'-d',runtime,path.join(runtime,file),path.join(__dirname,'Worker.java')])
console.log('音紋サーチの実行環境を作成しました。',runtime)
