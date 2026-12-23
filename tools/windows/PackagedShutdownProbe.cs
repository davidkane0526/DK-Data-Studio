// Build/QA tool, not application runtime. No PID-based tree reconstruction.
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace Dkds.PackagedShutdown
{
    public sealed class Probe : IDisposable
    {
        private const uint CreateSuspended = 0x00000004;
        private const uint KillOnJobClose = 0x00002000;
        private const uint QueryAndSynchronize = 0x00101000;
        private const uint WaitTimeout = 0x00000102;
        private const uint OwnerWindow = 4;
        private const uint WmClose = 0x0010;
        private const int BasicAccounting = 1, ExtendedLimits = 9;
        private IntPtr job;
        public uint RootProcessId { get; private set; }

        // Short-lived, validated window observation, never a kill target.
        public sealed class Window
        {
            public IntPtr Handle { get; private set; }
            public uint ProcessId { get; private set; }
            internal long CreationTime { get; private set; }
            internal Window(IntPtr handle, uint pid, long creationTime)
            {
                Handle = handle;
                ProcessId = pid;
                CreationTime = creationTime;
            }
        }

        public sealed class Counts
        {
            public uint Active { get; private set; }
            public uint Total { get; private set; }
            internal Counts(uint active, uint total) { Active = active; Total = total; }
        }

        private Probe(IntPtr handle, uint pid) { job = handle; RootProcessId = pid; }
        private static Win32Exception LastError(string action)
        {
            int code = Marshal.GetLastWin32Error();
            return new Win32Exception(code, action + ": " + new Win32Exception(code).Message);
        }

        // Assign before resuming: a Portable/NSIS launcher can spawn a child and
        // exit before the first observation. An isolated job retains that child.
        // No breakaway flags or resource/UI limits. Kill-on-close is only the
        // failure/runner-cancellation cleanup; it is never used to pass a test.
        public static Probe Start(string image, string arguments, string cwd)
        {
            if (Environment.OSVersion.Platform != PlatformID.Win32NT)
                throw new PlatformNotSupportedException("Packaged Windows shutdown requires Win32 Job Objects.");
            if (!Path.IsPathRooted(image) || !File.Exists(image))
                throw new ArgumentException("An existing, absolute packaged executable path is required.", "image");
            IntPtr handle = CreateJobObjectW(IntPtr.Zero, null);
            if (handle == IntPtr.Zero) throw LastError("CreateJobObject");
            var info = new ProcessInformation();
            bool transferred = false;
            try
            {
                var limits = new JobExtendedLimits();
                limits.Basic.LimitFlags = KillOnJobClose;
                if (!SetInformationJobObject(handle, ExtendedLimits, ref limits, (uint)Marshal.SizeOf(typeof(JobExtendedLimits))))
                    throw LastError("SetInformationJobObject (isolated cleanup)");
                var startup = new StartupInfo();
                startup.Size = (uint)Marshal.SizeOf(typeof(StartupInfo));
                var command = new StringBuilder("\"" + image + "\"" +
                    (String.IsNullOrEmpty(arguments) ? "" : " " + arguments));
                if (!CreateProcessW(image, command, IntPtr.Zero, IntPtr.Zero, false,
                    CreateSuspended, IntPtr.Zero, cwd, ref startup, out info))
                    throw LastError("CreateProcess (suspended packaged runtime)");
                if (!AssignProcessToJobObject(handle, info.Process))
                    throw LastError("AssignProcessToJobObject (no PID fallback)");
                if (ResumeThread(info.Thread) == UInt32.MaxValue)
                    throw LastError("ResumeThread (packaged runtime)");
                var result = new Probe(handle, info.ProcessId);
                transferred = true;
                return result;
            }
            finally
            {
                if (!transferred && info.Process != IntPtr.Zero)
                    TerminateProcess(info.Process, 1); // just the directly created/suspended handle
                if (info.Thread != IntPtr.Zero) CloseHandle(info.Thread);
                if (info.Process != IntPtr.Zero) CloseHandle(info.Process);
                if (!transferred) CloseHandle(handle);
            }
        }

        private IntPtr Job()
        {
            if (job == IntPtr.Zero) throw new ObjectDisposedException("PackagedShutdown.Probe");
            return job;
        }

        public Counts GetCounts()
        {
            JobAccounting accounting;
            if (!QueryInformationJobObject(Job(), BasicAccounting, out accounting,
                (uint)Marshal.SizeOf(typeof(JobAccounting)), IntPtr.Zero))
                throw LastError("QueryInformationJobObject (accounting)");
            return new Counts(accounting.ActiveProcesses, accounting.TotalProcesses);
        }

        private static void SleepUntilNextPoll(Stopwatch watch, int timeoutMs)
        {
            long remaining = timeoutMs - watch.ElapsedMilliseconds;
            if (remaining > 0) Thread.Sleep((int)Math.Min(50, remaining));
        }

        public bool WaitForEmpty(int timeoutMs)
        {
            if (timeoutMs < 1) throw new ArgumentOutOfRangeException("timeoutMs");
            var watch = Stopwatch.StartNew();
            do
            {
                if (GetCounts().Active == 0) return true;
                SleepUntilNextPoll(watch, timeoutMs);
            } while (watch.ElapsedMilliseconds < timeoutMs);
            return GetCounts().Active == 0;
        }

        // Keep the handle across the identity check and a possible WM_CLOSE.
        // Ignore unrelated windows even if Windows has reused an old process ID.
        private IntPtr OpenOwnedWindowProcess(IntPtr window, out uint pid, out long creation)
        {
            creation = 0;
            if (GetWindowThreadProcessId(window, out pid) == 0 || pid == 0) return IntPtr.Zero;
            IntPtr process = OpenProcess(QueryAndSynchronize, false, pid);
            if (process == IntPtr.Zero) return IntPtr.Zero;
            long exit, kernel, user;
            uint currentPid;
            bool contained;
            if (IsProcessInJob(process, Job(), out contained) && contained
                && WaitForSingleObject(process, 0) == WaitTimeout
                && GetProcessTimes(process, out creation, out exit, out kernel, out user)
                && GetWindowThreadProcessId(window, out currentPid) != 0 && currentPid == pid)
                return process;
            CloseHandle(process);
            return IntPtr.Zero;
        }

        private Window FindWindow(string expectedImageName)
        {
            Window result = null;
            EnumWindowsProc visitor = delegate(IntPtr window, IntPtr ignored)
            {
                if (result != null || !IsWindowVisible(window) || GetWindow(window, OwnerWindow) != IntPtr.Zero)
                    return true;
                uint pid;
                long start;
                var process = OpenOwnedWindowProcess(window, out pid, out start);
                if (process == IntPtr.Zero) return true;
                try
                {
                    var path = new StringBuilder(1024);
                    uint length = (uint)path.Capacity;
                    // The wrapper may have a splash; require the application executable window.
                    if (QueryFullProcessImageNameW(process, 0, path, ref length)
                        && String.Equals(Path.GetFileName(path.ToString()), expectedImageName, StringComparison.OrdinalIgnoreCase))
                        result = new Window(window, pid, start);
                }
                finally { CloseHandle(process); }
                return true;
            };
            if (!EnumWindows(visitor, IntPtr.Zero)) throw LastError("EnumWindows (packaged runtime)");
            return result;
        }

        public Window WaitForWindow(string expectedImageName, int timeoutMs)
        {
            if (timeoutMs < 1) throw new ArgumentOutOfRangeException("timeoutMs");
            var watch = Stopwatch.StartNew();
            do
            {
                var window = FindWindow(expectedImageName);
                if (window != null) return window;
                if (GetCounts().Active == 0) return null;
                SleepUntilNextPoll(watch, timeoutMs);
            } while (watch.ElapsedMilliseconds < timeoutMs);
            return null;
        }

        public void RequestClose(Window expected)
        {
            if (expected == null) throw new ArgumentNullException("expected");
            uint pid;
            long start;
            var process = OpenOwnedWindowProcess(expected.Handle, out pid, out start);
            if (process == IntPtr.Zero)
                throw new InvalidOperationException("The packaged application window no longer belongs to this test.");
            try
            {
                if (pid != expected.ProcessId || start != expected.CreationTime)
                    throw new InvalidOperationException("The packaged application window identity changed.");
                if (!PostMessageW(expected.Handle, WmClose, IntPtr.Zero, IntPtr.Zero))
                    throw LastError("PostMessage(WM_CLOSE)");
            }
            finally { CloseHandle(process); }
        }

        public void Dispose()
        {
            var handle = job;
            job = IntPtr.Zero;
            if (handle != IntPtr.Zero) CloseHandle(handle);
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JobBasicLimits
        {
            public long PerProcessUserTime, PerJobUserTime;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSet, MaximumWorkingSet;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass, SchedulingClass;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct IoCounters
        {
            public ulong ReadOperations, WriteOperations, OtherOperations,
                ReadBytes, WriteBytes, OtherBytes;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct JobExtendedLimits
        {
            public JobBasicLimits Basic;
            public IoCounters Io;
            public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct JobAccounting
        {
            public long UserTime, KernelTime, PeriodUserTime, PeriodKernelTime;
            public uint PageFaults, TotalProcesses, ActiveProcesses, TerminatedProcesses;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct StartupInfo
        {
            public uint Size;
            public IntPtr Reserved, Desktop, Title;
            public uint X, Y, XSize, YSize, XCountChars, YCountChars, FillAttribute, Flags;
            public ushort ShowWindow, ReservedSize;
            public IntPtr ReservedBytes, StdInput, StdOutput, StdError;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct ProcessInformation
        {
            public IntPtr Process, Thread;
            public uint ProcessId, ThreadId;
        }

        private delegate bool EnumWindowsProc(IntPtr window, IntPtr data);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
        private static extern IntPtr CreateJobObjectW(IntPtr security, string name);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref JobExtendedLimits info, uint size);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool QueryInformationJobObject(IntPtr job, int infoClass, out JobAccounting info, uint size, IntPtr returned);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
        private static extern bool CreateProcessW(string image, StringBuilder command, IntPtr processAttrs,
            IntPtr threadAttrs, bool inheritsHandles, uint flags, IntPtr environment, string cwd,
            ref StartupInfo startup, out ProcessInformation info);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint ResumeThread(IntPtr thread);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool TerminateProcess(IntPtr process, uint code);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(uint desiredAccess, bool inheritHandle, uint pid);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool IsProcessInJob(IntPtr process, IntPtr job, [MarshalAs(UnmanagedType.Bool)] out bool result);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetProcessTimes(IntPtr process, out long startTime, out long exitTime, out long kernel, out long user);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
        private static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder name, ref uint length);
        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr data);
        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")]
        private static extern IntPtr GetWindow(IntPtr window, uint command);
        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern bool PostMessageW(IntPtr window, uint message, IntPtr wparam, IntPtr lparam);
    }
}
