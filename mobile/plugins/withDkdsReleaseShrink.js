'use strict';
// Single production shrink policy for generated Android projects. Keep the
// app-owned native boundary and reflection-driven SMB crypto intact. Start
// with dead-code removal only; do not change names or optimize method bodies.
const fs=require('node:fs'),path=require('node:path');
const SETTINGS=Object.freeze({
  'android.enableMinifyInReleaseBuilds':'true',
  'android.enableShrinkResourcesInReleaseBuilds':'false'
});
const BEGIN='# BEGIN DKDS RELEASE SHRINK POLICY';
const END='# END DKDS RELEASE SHRINK POLICY';
function applyProperties(rows){
  return [...rows.filter(row=>row.type!=='property'||!Object.hasOwn(SETTINGS,row.key)),
    ...Object.entries(SETTINGS).map(([key,value])=>({type:'property',key,value}))];
}
function applyRules(source,packageName){
  if(!/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/.test(packageName))throw Error('Invalid Android application package');
  const start=source.indexOf(BEGIN),end=source.indexOf(END);
  if((start<0)!==(end<0)||start>=0&&(end<start||source.indexOf(BEGIN,start+BEGIN.length)>=0||source.indexOf(END,end+END.length)>=0))throw Error('Malformed existing DKDS release shrink policy');
  const prior=start<0?source:source.slice(0,start)+source.slice(end+END.length);
  return prior.trimEnd()+'\n\n'+[
    BEGIN,
    '-dontobfuscate',
    '-dontoptimize',
    '-keepattributes RuntimeVisibleAnnotations,RuntimeInvisibleAnnotations,AnnotationDefault,Signature,InnerClasses,EnclosingMethod',
    '# Native host, update, document, TCP, SMB, MCP, LAN and plugin bridge.',
    '-keep class '+packageName+'.** { *; }',
    '-keepclassmembers class * { @com.facebook.react.bridge.ReactMethod <methods>; }',
    '# SMB authentication dynamically resolves cryptographic provider algorithms.',
    '-keep class jcifs.** { *; }',
    '-keep class org.bouncycastle.** { *; }',
    END
  ].join('\n')+'\n';
}
function withDkdsReleaseShrink(config){
  const {withGradleProperties,withDangerousMod}=require('expo/config-plugins');
  config=withGradleProperties(config,mod=>{
    mod.modResults=applyProperties(mod.modResults);
    return mod;
  });
  return withDangerousMod(config,['android',async mod=>{
    const app=path.join(mod.modRequest.platformProjectRoot,'app');
    const build=fs.readFileSync(path.join(app,'build.gradle'),'utf8');
    for(const key of Object.keys(SETTINGS)){
      if(!build.includes(key))throw Error('Generated Android template does not consume release shrink property: '+key);
    }
    if(!build.includes('proguard-rules.pro'))throw Error('Generated Android release does not consume application ProGuard rules.');
    const rules=path.join(app,'proguard-rules.pro');
    fs.writeFileSync(rules,applyRules(fs.readFileSync(rules,'utf8'),config.android.package),'utf8');
    return mod;
  }]);
}
module.exports=withDkdsReleaseShrink;
module.exports.applyProperties=applyProperties;
module.exports.applyRules=applyRules;
module.exports.SETTINGS=SETTINGS;
