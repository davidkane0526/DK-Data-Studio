$ErrorActionPreference='Stop'
# Fixed Authenticode verification. The pinned signer is extracted from the
# same WinVerifyTrust provider state, not a separate unverified cert query.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;
public static class PairedSignature {
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
 struct FileInfo { public uint cbStruct; [MarshalAs(UnmanagedType.LPWStr)] public string file; public IntPtr handle,knownSubject; }
 [StructLayout(LayoutKind.Sequential)]
 struct TrustData { public uint cbStruct; public IntPtr policy,client; public uint ui,revocation,choice; public IntPtr fileInfo; public uint action; public IntPtr state,url; public uint flags,context; public IntPtr signatureSettings; }
 [StructLayout(LayoutKind.Sequential)]
 struct SignerPrefix { public uint size; public System.Runtime.InteropServices.ComTypes.FILETIME verifiedAsOf; public uint certCount; public IntPtr certs; public uint signerType; public IntPtr signerInfo; public uint error; }
 [StructLayout(LayoutKind.Sequential)]
 struct CertPrefix { public uint size; public IntPtr cert; [MarshalAs(UnmanagedType.Bool)] public bool commercial, trustedRoot, selfSigned, testCert; public uint revokedReason,confidence,error; }
 [DllImport("wintrust.dll",ExactSpelling=true,PreserveSig=true)] static extern int WinVerifyTrust(IntPtr window,ref Guid action,ref TrustData data);
 [DllImport("wintrust.dll",ExactSpelling=true)] static extern IntPtr WTHelperProvDataFromStateData(IntPtr state);
 [DllImport("wintrust.dll",ExactSpelling=true)] static extern IntPtr WTHelperGetProvSignerFromChain(IntPtr provider,uint signer,[MarshalAs(UnmanagedType.Bool)] bool counterSigner,uint counterIndex);
 public static string Verify(string file) {
  Guid action=new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
  FileInfo fi=new FileInfo{cbStruct=(uint)Marshal.SizeOf(typeof(FileInfo)),file=file};
  IntPtr ptr=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(FileInfo)));
  Marshal.StructureToPtr(fi,ptr,false);
  TrustData data=new TrustData{cbStruct=(uint)Marshal.SizeOf(typeof(TrustData)),ui=2,revocation=0,choice=1,fileInfo=ptr,action=1,flags=0x1000};
  try {
   uint status=unchecked((uint)WinVerifyTrust(new IntPtr(-1),ref action,ref data));
   if(status!=0&&status!=0x800B0109)return status.ToString("X8")+"||0";
   if(data.state==IntPtr.Zero)return status.ToString("X8")+"||0";
   IntPtr provider=WTHelperProvDataFromStateData(data.state);
   if(provider==IntPtr.Zero)return status.ToString("X8")+"||0";
   IntPtr signer=WTHelperGetProvSignerFromChain(provider,0,false,0);
   if(signer==IntPtr.Zero)return status.ToString("X8")+"||0";
   SignerPrefix sg=(SignerPrefix)Marshal.PtrToStructure(signer,typeof(SignerPrefix));
   if(sg.certCount==0||sg.certs==IntPtr.Zero)return status.ToString("X8")+"||0";
   CertPrefix cert=(CertPrefix)Marshal.PtrToStructure(sg.certs,typeof(CertPrefix));
   if(cert.cert==IntPtr.Zero)return status.ToString("X8")+"||0";
   string thumb;
   using(X509Certificate2 leaf=new X509Certificate2(cert.cert)){thumb=leaf.Thumbprint.ToUpperInvariant();}
   // Private publisher certificate: only the precise untrusted-root result
   // for an actually self-signed one-certificate primary chain may be pinned.
   bool privateRoot=status==0x800B0109&&sg.certCount==1&&cert.selfSigned&&!cert.testCert&&cert.revokedReason==0&&(sg.error==0||sg.error==status)&&(cert.error==0||cert.error==status);
   return status.ToString("X8")+"|"+thumb+"|"+(status==0||privateRoot?"1":"0");
  } finally {
   if(data.state!=IntPtr.Zero){data.action=2;WinVerifyTrust(new IntPtr(-1),ref action,ref data);}
   Marshal.DestroyStructure(ptr,typeof(FileInfo));Marshal.FreeHGlobal(ptr);
  }
 }
}
'@
if (![IO.Path]::IsPathRooted($env:DKDS_PAIRED_SIGNED_FILE)) { throw 'Exact signed file path required.' }
[Console]::Out.Write([PairedSignature]::Verify($env:DKDS_PAIRED_SIGNED_FILE))
