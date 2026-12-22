import { convertFileSrc } from "@tauri-apps/api/core";
import { invokeExtractCoverArt } from "$lib/features/media/api";
import { CD_COLORS } from "$lib/shared/constants";
import {
  loadCdColor as dbLoadCdColor,
  saveCdColor as dbSaveCdColor,
} from "$lib/services/database";
import { loadCdColor, saveCdColor } from "$lib/services/storage";

export interface CdColorSetters {
  setCdColor: (v: string) => void;
  setCdColorIndex: (v: number) => void;
  setCoverArtSrc: (v: string) => void;
}

let cdColorGen = 0;

export async function loadCdColorForFile(
  filePath: string,
  setters: CdColorSetters,
) {
  const gen = ++cdColorGen;
  const idx = await dbLoadCdColor(filePath).catch(() => loadCdColor(filePath));
  if (gen !== cdColorGen) return;
  if (idx >= 0 && idx < CD_COLORS.length) {
    setters.setCdColorIndex(idx);
    setters.setCdColor(CD_COLORS[idx]);
  } else {
    const rand = Math.floor(Math.random() * CD_COLORS.length);
    dbSaveCdColor(filePath, rand);
    setters.setCdColorIndex(rand);
    setters.setCdColor(CD_COLORS[rand]);
  }
  invokeExtractCoverArt(filePath)
    .then((coverPath) => {
      if (gen !== cdColorGen) return;
      setters.setCoverArtSrc(coverPath ? convertFileSrc(coverPath) : "");
    })
    .catch(() => {
      if (gen !== cdColorGen) return;
      setters.setCoverArtSrc("");
    });
}
