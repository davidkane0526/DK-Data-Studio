'use strict';
// Single production shrink policy for generated Android projects. Keep the
// app-owned native boundary and reflection-driven SMB crypto intact. Start
// with dead-code removal only; do not change names or optimize method bodies.
const fs=require('node:fs'),path=require('node:path');
const SETTINGS=Object.freeze({
  'android.enableMinifyInReleaseBuilds':'true',
  'android.enableShrinkResourcesInReleaseBuilds':'false'
});
// jCIFS 2.1.10 Crypto.getMD4() and SMB2/3 signing explicitly select BC.
// BC 1.76 loads these mapping classes by name; their implementation names
// are registered as strings. The remaining library is subject to reachability.
const SMB_REFLECTION_CLASSES=Object.freeze([
  "org.bouncycastle.jcajce.provider.digest.MD4$Mappings",
  "org.bouncycastle.jcajce.provider.digest.MD4$Digest",
  "org.bouncycastle.jcajce.provider.symmetric.AES$Mappings",
  "org.bouncycastle.jcajce.provider.symmetric.AES$AESCMAC"
]);
// The Android host only creates NtlmPasswordAuthenticator and never provides
// LDAP certificate lookup, Kerberos/JAAS credentials or servlet hosting.
// SLF4J 1.x intentionally falls back to NOP when its optional binder is absent.
// Exact classes from R8 diagnostics, not a package-wide suppression.
const OPTIONAL_JVM_CLASSES=Object.freeze([
  "javax.naming.NamingEnumeration",
  "javax.naming.NamingException",
  "javax.naming.directory.Attribute",
  "javax.naming.directory.Attributes",
  "javax.naming.directory.DirContext",
  "javax.naming.directory.InitialDirContext",
  "javax.naming.directory.SearchControls",
  "javax.naming.directory.SearchResult",
  "javax.security.auth.callback.NameCallback",
  "javax.security.auth.kerberos.KerberosKey",
  "javax.security.auth.kerberos.KerberosPrincipal",
  "javax.security.auth.kerberos.KerberosTicket",
  "javax.security.auth.login.AppConfigurationEntry$LoginModuleControlFlag",
  "javax.security.auth.login.AppConfigurationEntry",
  "javax.security.auth.login.Configuration",
  "javax.security.auth.login.LoginContext",
  "javax.servlet.Filter",
  "javax.servlet.FilterChain",
  "javax.servlet.FilterConfig",
  "javax.servlet.ServletConfig",
  "javax.servlet.ServletException",
  "javax.servlet.ServletOutputStream",
  "javax.servlet.ServletRequest",
  "javax.servlet.ServletResponse",
  "javax.servlet.http.HttpServlet",
  "javax.servlet.http.HttpServletRequest",
  "javax.servlet.http.HttpServletRequestWrapper",
  "javax.servlet.http.HttpServletResponse",
  "javax.servlet.http.HttpSession",
  "org.ietf.jgss.GSSContext",
  "org.ietf.jgss.GSSCredential",
  "org.ietf.jgss.GSSException",
  "org.ietf.jgss.GSSManager",
  "org.ietf.jgss.GSSName",
  "org.ietf.jgss.MessageProp",
  "org.ietf.jgss.Oid",
  "org.slf4j.impl.StaticLoggerBinder"
]);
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
    '# SMB reflection entry points only; direct dependencies are handled by R8.',
    ...SMB_REFLECTION_CLASSES.map(name=>'-keep class '+name+' { *; }'),
    '# Optional desktop JVM APIs absent on Android (audited individually).',
    ...OPTIONAL_JVM_CLASSES.map(name=>'-dontwarn '+name),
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
module.exports.SMB_REFLECTION_CLASSES=SMB_REFLECTION_CLASSES;
module.exports.OPTIONAL_JVM_CLASSES=OPTIONAL_JVM_CLASSES;
