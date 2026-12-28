from pathlib import Path
import copy, importlib.util, json, unittest
spec=importlib.util.spec_from_file_location('summary',Path(__file__).with_name('summarize-current.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
PINS=json.loads(Path(__file__).with_name('pins.json').read_text())
class SummaryTests(unittest.TestCase):
    def make(self):
        rows=[]
        for i,(kind,phase,pair,profile) in enumerate(m.EXPECTED,1):
            # Synthetic fixtures for report schema only, never real benchmark evidence.
            raw=100 if kind=='electron' else 50
            r={k:raw for k in m.METRICS};r.update(host=kind,phase=phase,pair=pair,profile=profile,sample=i,version=PINS[kind]['version'],image='fixture-image',normalClose=True,nativeClicks=1,firstOpenerMs=raw,firstClickMs=raw,compactTrack={'passed':True,'actualWidth':860,'expectedWidth':860,'actualHeight':640,'expectedHeight':640,'tolerance':8},memoryObservations=[{'Processes':3,'PrivateWorkingSetBytes':100} for _ in range(3)],diagnostics={} if phase=='separate-optional-startup-trace' else None)
            rows.append(r)
        return {'schema':2,'pins':PINS,'signature':{'electron':'Valid Authenticode; independent timestamp proof','tauri':'Pinned minisign/Ed25519 updater signature verified'},'environment':{'image':'fixture-image','freshLaunchOrder':'ETTEET','osCacheFlushed':False,'normalDiagnostics':False},'installations':{k:{'milliseconds':100} for k in m.KINDS},'samples':rows}
    def test_paired_fresh_only(self):
        report=self.make();report['samples'][0]['interactiveMs']=9999;report['samples'][-1]['interactiveMs']=8888
        a=m.summarize(report,PINS)['matchedThreePairs']['interactiveMs'];self.assertEqual(a['electronMedian'],100);self.assertEqual(a['tauriMedian'],50);self.assertEqual(a['medianPairedDeltaTauriMinusElectron'],-50)
    def test_incomplete_or_wrong_scope_refused(self):
        for change in ('missing','pair','diagnostic','track','memory','close','version','signature'):
            report=self.make()
            if change=='missing': report['samples'].pop()
            elif change=='pair':report['samples'][4]['pair']=2
            elif change=='diagnostic':report['samples'][5]['diagnostics']={}
            elif change=='track':report['samples'][6]['compactTrack']['passed']=False
            elif change=='memory':report['samples'][6]['memoryObservations'].pop()
            elif change=='close':report['samples'][7]['normalClose']=False
            elif change=='signature':report['signature']['tauri']='unverified'
            else:report['samples'][7]['version']='wrong'
            with self.subTest(change=change), self.assertRaises(ValueError):m.summarize(report,PINS)
if __name__=='__main__':unittest.main()
