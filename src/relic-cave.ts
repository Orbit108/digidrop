import type { Armor } from "./armor.js";

// The two crystal clusters share the color of the crest above the tunnel.
const cave = [
  "                   kkkkkkkk",
  "                kkkhhhlllllkk",
  "              kkhllyyGGGllmmmkk",
  "             khllGGggggGGGmsssmkk",
  "          kkkhllgggmsmsgggslhllmsk",
  "         khlhhlmbbbbbbbbbbbdmllmssk",
  "        khhlllmbbbbbbbbbbbbbdmlmsddk",
  "       khllmmdbbbbbbbbbbbbbbbdmsdmmmk",
  "       kllmmsdbbbbbbbbbbbbbbbdsdhllmsk",
  "      khmmdsdbbbbbbbbbbbbbbbbbdmllsmsk",
  "     khlllsmdbbbbbbbbbbbbbbbbdmlmmsssdk",
  "     khllmmsdbbbbbbbbbbbbbbbdmssdddsddk",
  "    klllmsssdkddbbbbbbbbbbddshlllsddsssk",
  "    kllmssdkhllmmdddddddddmhlllmmsdmlmsk",
  "   khmmsdkhllmmmsshhhhlllmlmllmsdsmllmmsk",
  "   kllmsdhlmmssdmlmlllmmmsdmmmsddmllmmssk",
  "  khmmdshlmmssddssssssssssddssdkgGGmmsddk",
  "  klmsdhllmsdddbbbbbbbbbbbdddskGyyGggsssdk",
  "  kmsdhllmdddbbb@@@@@@@@@bbbdskGGgggmslsdk",
  " kllsdkmmdddbb@@@@@@@@@@@@@bbbdggmsdmlmssdk",
  " khlmsdssddbb@@@@@@@@@@@@@@@bbbdsmmdmmsdddk",
  " kllmsdkkdbk@@@@@@@@@@@@@@@@@bbbdssdsddhllsk",
  " kmmskhllsk*k@@@@@@@@@@@@@@@@bbbdssdkhllmmsk",
  " kssdhllkskcCk@@@@@@@@@@@@@@@@bbkmdshlllmssdk",
  " kdshhlk*kccCk@@@@@@@@@@@@@@@@bk*kskllmmssddk",
  " kGglllkcckcCk@@@@@@@@@@@@@@@@bkcCk*kmsddsdsk",
  "kyGGggmskCCCk@@@@@@@@@@@@@@@@@bkcCcckdhllmmsdk",
  "kGgggssddkkk@@@@@@@@@@@@@@@@@@bbkCCklkllmmssdk",
  "kgdkhhllsdkbbb@@@@@@@@@@@@@@bbbkkkklmsdmsddggk",
  "kkhlllmmskddbbbbb@@@@@@@@bbbbddkmllmssddkGGGygk",
  "khllmmssdkhllsdddddbbbbbddddsskdssdddkhllmggGk",
  "kmmssddkllmmssdmmmssdddssmmmdskhllmskllmmssgdk",
  " kkkkkkksdddkklmmmlmmmmlmmmmllkmmsssdkkkkkkkk",
  "        kkkk   sssmmssmlmmss    kkkk"
];
const rock: Record<string, string> = {
  k: "#09131f", d: "#263344", s: "#455267", m: "#67788b", l: "#93a4ad", h: "#cdd7cc",
  g: "#236050", G: "#59a553", y: "#bbe25e", b: "#192333", "@": "#06091a", "*": "#fffde7"
};

const caves = new Map<Armor, HTMLCanvasElement>();

export function caveSprite(armor: Armor, color: string) {
  const cached = caves.get(armor);
  if (cached) return cached;
  const sprite = document.createElement("canvas");
  sprite.width = 47;
  sprite.height = cave.length;
  const ctx = sprite.getContext("2d")!;
  cave.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const pixel = row[x];
      if (pixel === " ") continue;
      ctx.fillStyle = rock[pixel] ?? color;
      ctx.fillRect(x, y, 1, 1);
      if (pixel === "C") {
        ctx.fillStyle = "#0b14246e";
        ctx.fillRect(x, y, 1, 1);
      }
    }
  });
  caves.set(armor, sprite);
  return sprite;
}
