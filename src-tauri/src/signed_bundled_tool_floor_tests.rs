use super::*;
#[test]
fn exact_signed_pulse_34_embedded_transition_preserves_historical_selector(){
    let baseline=Baseline::embedded("3.72.87").unwrap();
    assert!(baseline.embedded34(),"Embedded package must match the previously signed Pulse 1.9.34 exactly");
    let key=include_str!("../../updates/bundled-pulse/signing-public-key.pub").trim().to_owned();
    let raw=include_bytes!("../../updates/bundled-pulse/5c6a4f77b14ec7c1c6ca64d8fba554e5672aa37dd5424368fb4461773a321075/revisions/1.9.34/latest.json");
    let signature=include_str!("../../updates/bundled-pulse/5c6a4f77b14ec7c1c6ca64d8fba554e5672aa37dd5424368fb4461773a321075/revisions/1.9.34/latest.json.sig").trim();
    let archive=include_bytes!("../../updates/bundled-pulse/5c6a4f77b14ec7c1c6ca64d8fba554e5672aa37dd5424368fb4461773a321075/Pulse-Sampler-v1.9.34.dkplugin");
    assert_eq!(archive.len(),PULSE_34_BYTES);
    let (embedded,_)=crate::plugin_export::builtin_zip(ID).unwrap().unwrap();
    assert_eq!(embedded,&archive[..]);
    let record=Record{index:STANDARD.encode(raw),signature:signature.into(),archive:STANDARD.encode(archive)};
    let verified=verify(&record,&key,&baseline).expect("Actual historical signed selector must remain verifiable");
    assert!(baseline.absorbs(&verified.index));
    let mut wrong=record.clone();let mut bytes=archive.to_vec();bytes[102]^=1;wrong.archive=STANDARD.encode(bytes);
    assert!(verify(&wrong,&key,&baseline).is_err());
    let mut wrong=record.clone();let mut descriptor:Value=serde_json::from_slice(raw).unwrap();
    descriptor["baselineSha256"]=serde_json::json!(PULSE_34_SHA);
    wrong.index=STANDARD.encode(serde_json::to_vec(&descriptor).unwrap());
    assert!(verify(&wrong,&key,&baseline).is_err(),"Changed old descriptor cannot acquire new lane authority");
    let mut wrong=record.clone();let mut sig=decode(signature,MAX_SIGNATURE).unwrap();let end=sig.len()-3;sig[end]^=1;wrong.signature=STANDARD.encode(sig);
    assert!(verify(&wrong,&key,&baseline).is_err());
    for (selected,pending) in [(true,false),(false,true),(true,true)]{
        let dir=tempfile::tempdir().unwrap();
        let root=fs::canonicalize(dir.path()).unwrap();
        let authority=Authority(std::sync::Mutex::new(Some(Provider{root:root.clone(),key:key.clone(),baseline:baseline.clone(),product:true,fixture_record:None,startup:Default::default()})));
        authority.with_provider(|selector|selector.save(&State{
            selected:selected.then(||record.clone()),previous:None,
            pending:pending.then(||Pending{record:record.clone(),ticket:"prior-approved".into(),previous_digest:PULSE_33_SHA.into()})
        })).unwrap();
        let path=root.join(SELECTOR);
        let before=fs::read(&path).unwrap();
        // Ordinary app startup uses its embedded factory exactly once.
        let startup=authority.startup_list().unwrap();
        assert_eq!(startup,serde_json::json!({"packages":[],"trialIds":[]}));
        assert!(authority.selected_activity(&baseline.spec,"fixture".into()).unwrap().is_none());
        // No stale .34 button/approval is returned, nor may an old
        // restart intent publish/reload that already embedded version.
        assert!(authority.pending_product().unwrap().is_none());
        assert!(!authority.approved_candidate("1.9.34",PULSE_34_SHA).unwrap());
        assert_eq!(authority.product_current().unwrap(),serde_json::json!({"available":false,"version":"1.9.34","sha256":PULSE_34_SHA}));
        assert_eq!(authority.product_candidate(&verified.index).unwrap(),authority.product_current().unwrap());
        assert!(authority.promote_approved_restart("1.9.34",PULSE_34_SHA).is_err());
        assert!(authority.with_provider(|selector|selector.stage(record.clone())).is_err());
        assert_eq!(fs::read(&path).unwrap(),before,"Cold startup/check/stale install never modifies historical approved bytes");
    }
}
