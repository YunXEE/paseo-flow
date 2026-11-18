// Read-only APIs. The ASUS interface only exposes three fixed DSTS status requests.
// No firmware setters, fan controls, charge limits, or generic command entrypoints.
export const WINDOWS_NATIVE_STATUS = String.raw`
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
[StructLayout(LayoutKind.Sequential)]
public struct PulsePowerStatus {
  public byte ACLineStatus, BatteryFlag, BatteryLifePercent, SystemStatusFlag;
  public uint BatteryLifeTime, BatteryFullLifeTime;
}
public static class PulseNativeStatus {
  [DllImport("kernel32.dll", SetLastError=true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  private static extern bool GetSystemPowerStatus(out PulsePowerStatus status);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  private static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);
  [DllImport("kernel32.dll", SetLastError=true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  private static extern bool DeviceIoControl(SafeFileHandle handle, uint code, byte[] input, uint inputLength, byte[] output, uint outputLength, out uint returned, IntPtr overlapped);
  public static int[] ReadPower() {
    PulsePowerStatus status;
    if (!GetSystemPowerStatus(out status)) return null;
    return new int[] {status.ACLineStatus, status.BatteryFlag, status.BatteryLifePercent};
  }
  public static uint[] ReadAsusSensors() {
    // ASUS's existing driver requires read/write handle access for this IOCTL.
    // Every payload below is DSTS (read status), never DEVS (change settings).
    using (var handle=CreateFile(@"\\.\ATKACPI", 0xC0000000, 3, IntPtr.Zero, 3, 128, IntPtr.Zero)) {
      if (handle.IsInvalid) throw new InvalidOperationException("ASUS telemetry unavailable");
      uint[] ids={0x00120094,0x00110013,0x00110014};
      uint[] values=new uint[3];
      for (int i=0;i<ids.Length;i++) {
        byte[] input=new byte[16],output=new byte[16];
        Buffer.BlockCopy(BitConverter.GetBytes(0x53545344u),0,input,0,4);
        Buffer.BlockCopy(BitConverter.GetBytes(8u),0,input,4,4);
        Buffer.BlockCopy(BitConverter.GetBytes(ids[i]),0,input,8,4);
        uint returned;
        if (!DeviceIoControl(handle,0x0022240C,input,16,output,16,out returned,IntPtr.Zero) || returned<4)
          throw new InvalidOperationException("ASUS telemetry read failed");
        values[i]=BitConverter.ToUInt32(output,0);
      }
      return values;
    }
  }
}
`;
