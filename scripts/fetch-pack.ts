// Downloads the pilot pack into data/ (not committed).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const URL_ = "https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797841775583-dellivery_pack_v1.1.zip";
mkdirSync("data", { recursive: true });
writeFileSync("data/pack.zip", Buffer.from(await (await fetch(URL_)).arrayBuffer()));
execFileSync("unzip", ["-o", "-q", "data/pack.zip", "-d", "data"]);
console.log("pack saved in data/");
