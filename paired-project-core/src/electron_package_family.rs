//! Fixed build-time Electron product family, never a renderer/runtime path.
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum ProductFamily{Dkds,Dkts}
impl ProductFamily{
    pub(crate) fn parse(value:&str)->Option<Self>{match value{"dkds"=>Some(Self::Dkds),"dkts"=>Some(Self::Dkts),_=>None}}
    pub(crate) fn embedded()->Option<Self>{Self::parse(option_env!("DKDS_ELECTRON_PRODUCT_FAMILY")?)}
    pub(crate) fn name(self)->&'static str{match self{Self::Dkds=>"dkds",Self::Dkts=>"dkts"}}
    pub(crate) fn app_id(self)->&'static str{match self{Self::Dkds=>"com.dk.datastudio",Self::Dkts=>"studio.dk.test"}}
    pub(crate) fn parent_exe(self)->&'static str{match self{Self::Dkds=>"DK Data Studio.exe",Self::Dkts=>"DK Test Studio.exe"}}
    pub(crate) fn profile(self)->&'static str{match self{Self::Dkds=>"dkds-v1",Self::Dkts=>"dkts-v1"}}
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn family_accepts_only_two_exact_build_identities(){
        assert_eq!(ProductFamily::parse("dkds"),Some(ProductFamily::Dkds));
        assert_eq!(ProductFamily::parse("dkts"),Some(ProductFamily::Dkts));
        for x in ["","DKTS","studio.dk.test","../dkds","dkts-v1","other"]{assert!(ProductFamily::parse(x).is_none());}
        assert_ne!(ProductFamily::Dkds.parent_exe(),ProductFamily::Dkts.parent_exe());
        assert_ne!(ProductFamily::Dkds.profile(),ProductFamily::Dkts.profile());
        assert_ne!(ProductFamily::Dkds.app_id(),ProductFamily::Dkts.app_id());
    }
}
