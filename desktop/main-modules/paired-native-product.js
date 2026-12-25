'use strict';
// Canonical packaged Electron family, selected only from the trusted generated
// product profile and exact build metadata. No caller path/name overrides.
const DKDS=Object.freeze({family:'dkds',appId:'com.dk.datastudio',name:'DK Data Studio',parentExe:'DK Data Studio.exe',profileName:'dkds-v1'});
const DKTS=Object.freeze({family:'dkts',appId:'studio.dk.test',name:'DK Test Studio',parentExe:'DK Test Studio.exe',profileName:'dkts-v1'});
function forProfile(profile){
 if(!profile||profile.schema!==1)return null;
 if(profile.appId===DKDS.appId&&profile.name===DKDS.name)return DKDS;
 if(profile.appId===DKTS.appId&&profile.name===DKTS.name)return DKTS;
 return null;
}
function forPackage(pkg,profile){
 const family=forProfile(profile);
 if(!family||!pkg||pkg.build?.appId!==family.appId||pkg.build?.productName!==family.name||
    pkg.build?.win?.executableName!==family.name||
    (pkg.productName!==undefined&&pkg.productName!==family.name))return null;
 return family;
}
module.exports=Object.freeze({forProfile,forPackage});
