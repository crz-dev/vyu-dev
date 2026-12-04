import { invoke } from "@tauri-apps/api/core";

export interface PhoneShareInfo {
  url: string;
  qrSvg: string;
}

export async function invokeStartPhoneShare(
  filePath: string,
): Promise<PhoneShareInfo> {
  return invoke("start_phone_share", { filePath });
}

export async function invokeStopPhoneShare(): Promise<void> {
  return invoke("stop_phone_share");
}
