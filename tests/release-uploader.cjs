const {strict:assert}=require('node:assert');
const vm=require('node:vm'),fs=require('node:fs');
async function scenario(fail=false){
 const uploads=[],done=[],progress=[];
 class Upload {
  constructor(file,options){this.file=file;this.options=options;uploads.push(this)}
  async findPreviousUploads(){return ['saved-offset']}
  resumeFromPreviousUpload(value){this.resumed=value}
  start(){setTimeout(async()=>{
   try{
    const headers={};await this.options.onBeforeRequest({setHeader:(k,v)=>headers[k]=v});
    assert.equal(headers.authorization,'Bearer fresh-token');
    assert.equal(uploads.length,2,'both files start concurrently');
    assert.equal(this.resumed,'saved-offset');
    if(fail&&this.file.name==='audio')return this.options.onError(new Error('network'));
    this.options.onProgress(this.file.size);this.options.onSuccess();
   }catch(e){this.options.onError(e)}
  },this.file.name==='audio'?1:15)}
 }
 const context={window:{tus:{Upload}},tus:{Upload},URL};vm.createContext(context);
 vm.runInContext(fs.readFileSync('assets/release-uploader.js','utf8'),context);
 const files=['audio','art'].map(name=>({file:{name,size:10,lastModified:1},bucket:name,path:'artist/release/'+name,mime:'test',complete:()=>done.push(name)}));
 const run=context.window.uploadReleaseFiles({client:{auth:{getSession:async()=>({data:{session:{access_token:'fresh-token',user:{id:'artist'}}}})}},userId:'artist',supabaseUrl:'https://project.supabase.co',files,onProgress:(n,total)=>progress.push([n,total])});
 if(fail){await assert.rejects(run,/Retry upload/);assert.deepEqual(done,['art'],'failure waits for other upload before retry');}
 else{await run;assert.deepEqual(done,['audio','art']);assert.deepEqual(progress.at(-1),[20,20]);}
 for(const u of uploads){assert.equal(u.options.chunkSize,6291456);assert.equal(u.options.endpoint,'https://project.storage.supabase.co/storage/v1/upload/resumable');assert.ok((await u.options.fingerprint()).includes('artist/release/'));}
}
(async()=>{await scenario();await scenario(true);console.log('Concurrent transfers, authenticated requests, resume, progress and failure settlement passed');})().catch(e=>{console.error(e);process.exit(1)});
