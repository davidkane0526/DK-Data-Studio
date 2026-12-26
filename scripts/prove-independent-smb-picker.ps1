# Actual physical native picker/owner proof on a disposable hosted Windows runner.
# Creates only its own temporary read-only loopback fixture, never real user sessions.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
if (!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:DKDS_SMB_PROOF_RUNNER -cne 'github-hosted' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:DKDS_SMB_PICKER_PROOF -cne '1') {
    throw 'Disposable hosted Windows only.'
}
if ((Get-Service -Name LanmanServer).Status -ne 'Running') {
    Write-Output 'UNVERIFIED loopback SMB: existing Windows Server service is not running.'
    exit 2
}
if (!(Get-SmbServerConfiguration).EnableSMB2Protocol) {
    Write-Output 'UNVERIFIED loopback SMB: existing SMB2 server is unavailable.'
    exit 2
}
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
if (!$identity -or !$identity.User -or !$identity.Name) { throw 'Hosted token unavailable.' }
$principal=[Security.Principal.WindowsPrincipal]::new($identity)
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Output 'UNVERIFIED loopback SMB: hosted identity cannot create a temporary read-only share.'
    exit 2
}
$runner=[IO.Path]::GetFullPath($env:RUNNER_TEMP)
if (!(Test-Path -LiteralPath $runner -PathType Container)) { throw 'Missing hosted runner root.' }
$name='dkds-smb-proof-'+[Guid]::NewGuid().ToString('N')
$root=Join-Path $runner $name
$unc='\\127.0.0.1\'+$name
$drive=$null
foreach ($letter in ('ZYXWVUTSRQP' -split '' | Where-Object { $_ })) {
    $candidate=$letter+':'
    if (!(Get-PSDrive -Name $letter -ErrorAction SilentlyContinue) -and
        !(Get-SmbMapping -LocalPath $candidate -ErrorAction SilentlyContinue) -and
        ![IO.Directory]::Exists($candidate+'\')) {
        $drive=$candidate
        break
    }
}
if (!$drive -or (Get-SmbShare -Name $name -ErrorAction SilentlyContinue) -or (Test-Path -LiteralPath $root)) {
    throw 'No fresh isolated mapping or share name.'
}
$exitCode=-1
try {
    New-Item -Path (Join-Path $root 'OrdinalSample') -ItemType Directory -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $root 'OrdinalSample\sample.csv'),"x,y`n1,2`n",[Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText((Join-Path $root 'outside.csv'),"outside`n",[Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText((Join-Path $root 'OrdinalSample\secret.exe'),"unsupported`n",[Text.UTF8Encoding]::new($false))
    New-SmbShare -Name $name -Path $root -ReadAccess $identity.Name -CachingMode None -Temporary | Out-Null
    $share=Get-SmbShare -Name $name
    $rights=@(Get-SmbShareAccess -Name $name | Where-Object {$_.AccessControlType -eq 'Allow'})
    if ($share.Path -cne $root -or $rights.Count -ne 1 -or $rights[0].AccountName -ne $identity.Name -or $rights[0].AccessRight -ne 'Read') {
        throw 'Fixture read-only ACL mismatch.'
    }
    # Loopback only. Reuse the already logged-on Windows identity, no password.
    New-SmbMapping -LocalPath $drive -RemotePath $unc -Persistent $false | Out-Null
    $owned=Get-SmbMapping -LocalPath $drive
    if ($owned.RemotePath -cne $unc -or $owned.Status -ne 'OK') { throw 'Loopback map did not reach the exact temporary share.' }
    $env:DKDS_SMB_PROOF_UNC=$unc
    $env:DKDS_SMB_PROOF_DRIVE=$drive

    try {
        # The exact same native source already passed the real WNet mapped/UNC
        # scoped handle witness in run 51927459566. This retry is only the native
        # UI fixture. Actual data reads below still use the real SMB protocol.
        $env:DKDS_SMB_PROOF_LOCAL=Join-Path $root 'OrdinalSample'
        $exe=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\src-tauri\target\x86_64-pc-windows-msvc\release\dkds-smb-picker-proof.exe'))
        if (!(Test-Path -LiteralPath $exe -PathType Leaf) -or ((Get-Item -LiteralPath $exe).Attributes -band [IO.FileAttributes]::ReparsePoint) -or (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash -cne 'C144052A16F65ACD7213E9AECD0F5180C55FDF7E97EF25B7DE87036E14BEE2FA') { throw 'Exact retained native proof image mismatch.' }
        $log=Join-Path $root 'owner.out'
        $err=Join-Path $root 'owner.err'
        $hashes=@{}
        foreach($file in @('outside.csv','OrdinalSample\sample.csv','OrdinalSample\secret.exe')){
            $hashes[$file]=(Get-FileHash -LiteralPath (Join-Path $root $file) -Algorithm SHA256).Hash
        }
        Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms
        Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class DkdsSmbProofInput {
 [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder text,int cap);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder text,int cap);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
 [DllImport("user32.dll")] static extern void mouse_event(uint f,uint dx,uint dy,uint data,UIntPtr info);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr l);
 delegate bool EnumProc(IntPtr h,IntPtr l);
 [StructLayout(LayoutKind.Sequential)] struct RECT {public int left,top,right,bottom;}
 [StructLayout(LayoutKind.Sequential)] struct POINT {public int x,y;public POINT(int a,int b){x=a;y=b;}}
 static bool Exact(IntPtr h,uint pid) { uint p; return h!=IntPtr.Zero&&IsWindow(h)&&IsWindowVisible(h)&&GetWindowThreadProcessId(h,out p)!=0&&p==pid; }
 static string Text(IntPtr h) {var s=new StringBuilder(260);GetWindowText(h,s,s.Capacity);return s.ToString();}
 static string Class(IntPtr h) {var s=new StringBuilder(64);GetClassName(h,s,s.Capacity);return s.ToString();}
 public static int OwnerRootCount(uint pid){int count=0;EnumWindows((h,l)=>{if(Exact(h,pid)&&Text(h)=="DKDS scoped SMB picker proof owner"&&GetAncestor(h,2)==h)count++;return true;},IntPtr.Zero);return count;}
 public static IntPtr[] Dialogs(uint pid,IntPtr owner){
  var rows=new List<IntPtr>();EnumWindows((h,l)=>{if(Exact(h,pid)&&Text(h)=="DKDS scoped SMB folder picker"&&GetWindow(h,4)==owner&&Class(h)=="#32770")rows.Add(h);return true;},IntPtr.Zero);return rows.ToArray();
 }
 public static void RequireForeground(IntPtr h,uint pid) {if(!Exact(h,pid)||GetForegroundWindow()!=h)throw new Exception("Exact native window not foreground");}
 public static void Focus(IntPtr h,uint pid) {
  if(!Exact(h,pid)||GetAncestor(h,2)!=h)throw new Exception("Wrong native proof window");
  SetForegroundWindow(h);System.Threading.Thread.Sleep(200);
  if(GetForegroundWindow()!=h)throw new Exception("Native proof window not foreground");
 }
 static void Click(int x,int y) {if(!SetCursorPos(x,y))throw new Exception("Cursor unavailable");mouse_event(2,0,0,0,UIntPtr.Zero);System.Threading.Thread.Sleep(70);mouse_event(4,0,0,0,UIntPtr.Zero);}
 public static void ParentButton(IntPtr root,IntPtr button,uint pid) {
  if(!Exact(root,pid)||Text(root)!="DKDS scoped SMB picker proof owner"||!Exact(button,pid)||GetAncestor(button,2)!=root||Class(button)!="Button"||Text(button)!="Open native SMB folder picker")throw new Exception("Wrong exact fixture button");
  RECT r;if(!GetWindowRect(button,out r)||r.right<=r.left||r.bottom<=r.top)throw new Exception("Invalid native button bounds");
  SetForegroundWindow(root);System.Threading.Thread.Sleep(100);RequireForeground(root,pid);
  int x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
  if(WindowFromPoint(new POINT(x,y))!=button)throw new Exception("Exact fixture button point is covered");
  Click(x,y);
 }
 public static void DialogButton(IntPtr root,uint pid,double x,double y,double w,double h) {
  if(!Exact(root,pid)||GetForegroundWindow()!=root||w<=0||h<=0)throw new Exception("Wrong exact dialog click");
  RECT r;if(!GetWindowRect(root,out r)||x<r.left||y<r.top||x+w>r.right||y+h>r.bottom)throw new Exception("Dialog button outside own bounds");
  int cx=(int)(x+w/2),cy=(int)(y+h/2);IntPtr hit=WindowFromPoint(new POINT(cx,cy));
  if(!Exact(hit,pid)||GetAncestor(hit,2)!=root)throw new Exception("Exact dialog button point is covered");
  Click(cx,cy);
 }
}
'@
        function ReadLog {
            # Parent stdout is still open. Share its ongoing writes explicitly,
            # never wait for the foreign process to close its log file.
            try {
                if(Test-Path -LiteralPath $log){
                    $stream=[IO.File]::Open($log,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
                    try {
                        if($stream.Length -gt 65536){throw 'Unexpected proof log size.'}
                        $reader=[IO.StreamReader]::new($stream,[Text.Encoding]::UTF8,$true,1024,$true)
                        try{return $reader.ReadToEnd()}finally{$reader.Dispose()}
                    } finally {$stream.Dispose()}
                }
            } catch { }
            return ''
        }
        function WaitLine([string]$pattern,[int]$seconds=25){
            Write-Host ('WAIT native proof phase='+$stageLabel)
            $deadline=[DateTime]::UtcNow.AddSeconds($seconds)
            do{
                $match=[regex]::Match((ReadLog),$pattern,[Text.RegularExpressions.RegexOptions]::Multiline)
                if($match.Success){return $match}
                $proc.Refresh()
                if($proc.HasExited){throw 'Exact native test owner exited before expected stage.'}
                Start-Sleep -Milliseconds 100
            }while([DateTime]::UtcNow -lt $deadline)
            throw ('Timed out waiting for exact native proof phase '+$stageLabel+'; logchars='+(ReadLog).Length)
        }
        function WaitDialog([uint32]$child,[IntPtr]$owner){
            $deadline=[DateTime]::UtcNow.AddSeconds(15)
            do {
                $roots=@([DkdsSmbProofInput]::Dialogs($child,$owner))
                if($roots.Count -gt 1){throw 'Ambiguous exact picker dialog.'}
                if($roots.Count -eq 1){return $roots[0]}
                Start-Sleep -Milliseconds 120
            } while([DateTime]::UtcNow -lt $deadline)
            throw 'Actual parented native picker not found.'
        }
        function ClickDialogButton([IntPtr]$dialog,[uint32]$child,[string]$caption){
            [DkdsSmbProofInput]::Focus($dialog,$child)
            $ui=[Windows.Automation.AutomationElement]::FromHandle($dialog)
            if($ui.Current.ProcessId -ne $child -or $ui.Current.NativeWindowHandle -ne $dialog.ToInt64()){throw 'Native dialog accessibility identity mismatch.'}
            $condition=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button)
            $items=@($ui.FindAll([Windows.Automation.TreeScope]::Descendants,$condition))
            if($items.Count -gt 140){throw 'Unexpected picker control hierarchy.'}
            $candidate=@($items | Where-Object { $_.Current.ProcessId -eq $child -and $_.Current.Name -ceq $caption -and $_.Current.IsEnabled -and !$_.Current.IsOffscreen })
            if($candidate.Count -ne 1){throw ('Exact native picker button unavailable: '+$caption+' count='+$candidate.Count)}
            $r=$candidate[0].Current.BoundingRectangle
            [DkdsSmbProofInput]::DialogButton($dialog,$child,$r.X,$r.Y,$r.Width,$r.Height)
        }

        function PickerField([IntPtr]$dialog,[uint32]$child){
            [DkdsSmbProofInput]::RequireForeground($dialog,$child)
            $ui=[Windows.Automation.AutomationElement]::FromHandle($dialog)
            if(!$ui -or $ui.Current.ProcessId -ne $child -or $ui.Current.NativeWindowHandle -ne $dialog.ToInt64()){throw 'Native picker field scope mismatch.'}
            $condition=[Windows.Automation.OrCondition]::new(
                [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Edit),
                [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::ComboBox))
            $items=@($ui.FindAll([Windows.Automation.TreeScope]::Descendants,$condition))
            if($items.Count -gt 40){throw 'Unexpected native picker field hierarchy.'}
            $rows=@()
            foreach($el in $items){
                $cur=$el.Current
                if($cur.ProcessId -ne $child -or $cur.IsOffscreen -or !$cur.IsEnabled){continue}
                $nameKind=if($cur.Name -match '^(?i:Folder|File name)\s*:?$'){'folder-name'}elseif($cur.Name -match '^(?i:Address)(:|\s|$)'){'address'}elseif($cur.Name -match '^(?i:Search)(:|\s|$)'){'search'}else{'other'}
                $value=$null
                try{$value=$el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)}catch{}
                $hasValue=$null -ne $value -and !$value.Current.IsReadOnly
                $isEdit=$cur.ControlType -eq [Windows.Automation.ControlType]::Edit
                $id=[string]$cur.AutomationId
                Write-Host ('Owned picker field id='+$id+' kind='+$nameKind+' edit='+$isEdit+' writable='+$hasValue)
                if(!$hasValue){continue}
                $rank=if($nameKind -eq 'folder-name' -and $isEdit){1}elseif($nameKind -eq 'folder-name'){2}elseif($isEdit -and $id -in @('1001','1148') -and $nameKind -notin @('address','search')){3}else{9}
                $rows+=@([pscustomobject]@{Element=$el;Value=$value;Rank=$rank;Kind=$nameKind;Id=$id;Edit=$isEdit})
            }
            $best=@($rows | Where-Object {$_.Rank -lt 9} | Sort-Object Rank)
            if($best.Count -gt 0){
                $same=@($best | Where-Object {$_.Rank -eq $best[0].Rank})
                if($same.Count -ne 1){throw 'Ambiguous exact native folder field.'}
                return $same[0]
            }
            # Address fallback uses the real dialog, then reexamines the owned
            # accessibility tree, never a foreign global focused element.
            [System.Windows.Forms.SendKeys]::SendWait('%d')
            Start-Sleep -Milliseconds 500
            [DkdsSmbProofInput]::RequireForeground($dialog,$child)
            $edits=@($ui.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Edit)))
            $addresses=@()
            foreach($el in $edits){
                $cur=$el.Current
                if($cur.ProcessId -ne $child -or $cur.IsOffscreen -or !$cur.IsEnabled){continue}
                $id=[string]$cur.AutomationId
                $nameKind=if($cur.Name -match '^(?i:Address)(:|\s|$)'){'address'}else{'other'}
                $isAddress=$nameKind -eq 'address' -or $id -eq '41477'
                Write-Host ('Owned address field id='+$id+' kind='+$nameKind+' address='+$isAddress)
                if(!$isAddress){continue}
                try{$value=$el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)}catch{continue}
                if($value -and !$value.Current.IsReadOnly){$addresses+=@([pscustomobject]@{Element=$el;Value=$value;Rank=8;Kind='address';Id=$id;Edit=$true})}
            }
            if($addresses.Count -ne 1){throw ('Exact owned picker folder/address field unavailable count='+$addresses.Count)}
            return $addresses[0]
        }
        function EnterPickedPath([IntPtr]$dialog,[uint32]$child,[string]$path){
            $field=PickerField $dialog $child
            $r=$field.Element.Current.BoundingRectangle
            [DkdsSmbProofInput]::DialogButton($dialog,$child,$r.X,$r.Y,$r.Width,$r.Height)
            [DkdsSmbProofInput]::RequireForeground($dialog,$child)
            # Physical click targeted the exact named field; ValuePattern
            # enters only fixture text into this actual OS UI, no path IPC.
            $field.Value.SetValue($path)
            if([string]$field.Value.Current.Value -cne $path){throw 'Actual native picker edit did not accept exact fixture path.'}
            Write-Host ('ACTUAL native picker input id='+$field.Id+' kind='+$field.Kind+' exact=true')
            if($field.Kind -eq 'address'){
                [DkdsSmbProofInput]::RequireForeground($dialog,$child)
                [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
                Start-Sleep -Milliseconds 900
            }
            if([DkdsSmbProofInput]::IsWindow($dialog)){
                ClickDialogButton $dialog $child 'Select scoped folder'
            }
        }
        $proc=Start-Process -FilePath $exe -ArgumentList '--dkds-smb-picker-proof-parent-v1' -RedirectStandardOutput $log -RedirectStandardError $err -PassThru
        try {
            $stageLabel='owner-root';$ownerLine=WaitLine '^PICK_OWNER pid=(\d+) hwnd=(\d+) button=(\d+)\r?$'
            if([int]$ownerLine.Groups[1].Value -ne $proc.Id){throw 'Native owner PID mismatch.'}
            $owner=[IntPtr]::new([long]$ownerLine.Groups[2].Value)
            $button=[IntPtr]::new([long]$ownerLine.Groups[3].Value)
            foreach($stage in @('mapped','unc','cancel','local')){
                $stageLabel=$stage+'-ready';$stageLine=WaitLine ('^PICK_READY '+$stage+' owner=(\d+) child=(\d+) hwnd=(\d+)\r?$')
                if([int]$stageLine.Groups[1].Value -ne $proc.Id -or [long]$stageLine.Groups[3].Value -ne $owner.ToInt64()){throw 'Native picker owner changed.'}
                $child=[uint32]$stageLine.Groups[2].Value
                [DkdsSmbProofInput]::ParentButton($owner,$button,[uint32]$proc.Id)
                Write-Host ('ACTUAL native proof phase='+$stage+'-owner-click')
                $dialog=WaitDialog $child $owner
                Write-Host ('ACTUAL native proof phase='+$stage+'-dialog-owned')
                if($stage -eq 'cancel'){
                    ClickDialogButton $dialog $child 'Cancel'
                } else {
                    $path=switch($stage){ 'mapped'{$drive+'\OrdinalSample'} 'unc'{$unc+'\OrdinalSample'} 'local'{$env:DKDS_SMB_PROOF_LOCAL} }
                    [DkdsSmbProofInput]::Focus($dialog,$child)
                    EnterPickedPath $dialog $child $path
                }
                $stageLabel=$stage+'-result';$null=WaitLine ('^PICK_PASS '+$stage+': [^\r\n]+\r?$') 35
                Write-Output ('PASS actual native Windows picker '+$stage+' (exact owner, native selection)')
            }
            $stageLabel='complete';$null=WaitLine '^PICK_PROOF_COMPLETE\r?$' 20
            if(!$proc.WaitForExit(7000) -or $proc.ExitCode -ne 0){throw 'Native owner did not close normally.'}
            $out=ReadLog
            if($out -notmatch '(?m)^PICK_PASS lifecycle: one grant, revoke, old/foreign/replay/EOF denied, close=0\r?$'){throw 'Owner lifecycle proof absent.'}
            foreach($file in $hashes.Keys){if((Get-FileHash -LiteralPath (Join-Path $root $file) -Algorithm SHA256).Hash -cne $hashes[$file]){throw 'Fixture file changed.'}}
            $out -split '\r?\n' | Where-Object { $_ -match '^PICK_PASS|^PICK_PROOF_COMPLETE' } | Write-Output
        } finally {
            $proc.Refresh()
            Write-Host ('Exact fixture owner prior to cleanup exited='+$proc.HasExited+' ownerroots='+[DkdsSmbProofInput]::OwnerRootCount([uint32]$proc.Id))
            if(!$proc.HasExited){$proc.Kill();$null=$proc.WaitForExit(5000)}
            else { Write-Host ('Exact fixture owner terminal exit='+$proc.ExitCode) }
            $finalLog=ReadLog
            Write-Host ('Exact fixture owner stdout chars='+$finalLog.Length)
            $finalLog -split '\r?\n' | Where-Object { $_ -match '^PICK_(OWNER|READY|PASS|PROOF_COMPLETE)' } | Write-Output
            if(Test-Path -LiteralPath $err){Get-Content -LiteralPath $err | Where-Object { $_ -match '^PICK_PROOF_FAILED' } | Write-Output}
            Start-Sleep -Milliseconds 600
        }
    } finally {
        Remove-Item Env:DKDS_SMB_PROOF_UNC,Env:DKDS_SMB_PROOF_DRIVE,Env:DKDS_SMB_PROOF_LOCAL -ErrorAction SilentlyContinue
    }
    $exitCode=0
} finally {
    $closed=$true
    try {
        $owned=Get-SmbMapping -LocalPath $drive -ErrorAction SilentlyContinue
        if ($owned -and $owned.RemotePath -ceq $unc) { Remove-SmbMapping -LocalPath $drive -Force -Confirm:$false }
        elseif ($owned) { $closed=$false }
        $share=Get-SmbShare -Name $name -ErrorAction SilentlyContinue
        if ($share -and $share.Path -ceq $root) { Remove-SmbShare -Name $name -Force -Confirm:$false }
        elseif ($share) { $closed=$false }
        if ($closed -and (Test-Path -LiteralPath $root)) { Remove-Item -LiteralPath $root -Recurse -Force }
    } catch {$closed=$false}
    if ($closed) { Write-Output 'Temporary SMB fixture cleanup completed.' }
    else { Write-Output 'Temporary SMB fixture left to disposable runner; other mappings and shares were not touched.' }
}
exit $exitCode
