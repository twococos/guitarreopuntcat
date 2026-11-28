# Mostres dels instruments de l'acompanyament

Totes les mostres són CC0 1.0 (domini públic, https://creativecommons.org/publicdomain/zero/1.0/).
No cal atribució, però es documenta l'origen. Es generen amb `node scripts/prepare-samples.mjs`, que
baixa només els fitxers que es fan servir, barreja els micròfons en mono, en retalla la durada,
normalitza cada grup (un instrument o un kit sencer) i les codifica en MP3 de 96 kbps.

| Carpeta | Instrument | Origen | Llicència |
|---|---|---|---|
| `v1/piano/` | Osiris Piano (micròfons A, B i C, sense pedal), C2–C5, 2 capes | Versilian Studios i Karoryfer Samples, https://github.com/sfzinstruments/Osiris_Piano | CC0 1.0 |
| `v1/bass/` | Black and Blue Basses, «darkblack» (baix elèctric de 5 cordes amb els dits), E1–G3, 2 dinàmiques | Karoryfer Samples, https://github.com/sfzinstruments/karoryfer.black-and-blue-basses | CC0 1.0 |
| `v1/steel/` | Guitarra acústica d'acer: Martin HD28 (2017), E2–B5, una cada tercera menor | Jeff Learman, per al Discord SFZ GM Bank, https://github.com/sfzinstruments/Discord-SFZ-GM-Bank (la llicència és a la capçalera de l'SFZ) | CC0 1.0 |
| `v1/electric/`, `v1/electric-stac/` | Guitarra elèctrica sense efectes: Gretsch Anniversary («green»), E2–C#6, notes normals (2 dinàmiques) i apagades | Brian Wood i Karoryfer Samples, Black And Green Guitars, https://github.com/sfzinstruments/karoryfer.black-and-green-guitars | CC0 1.0 |
| `v1/kit/` | Virtuosity Drums (micro de prop, aeris i sala) i shaker | Versilian Studios i Karoryfer Samples, https://github.com/sfzinstruments/virtuosity_drums | CC0 1.0 |
| `v1/drums/rusty-*` | Big Rusty Drums: bateria amb baquetes i amb escombretes (micro de prop i aeris) | Karoryfer Samples, https://github.com/sfzinstruments/karoryfer.big-rusty-drums | CC0 1.0 |
| `v1/drums/swirly-*` | Swirly Drums: bateria, cencerro, bongos, djembé i caixó | Karoryfer Samples, https://github.com/sfzinstruments/karoryfer.swirly-drums | CC0 1.0 |
| `v1/drums/vcsl-*` | Caixó, picament de mans, cencerro, congues, bongos, pandereta, shaker, agogó, clàvies, bloc de fusta i güiro | Versilian Community Sample Library, https://github.com/sgossner/VCSL | CC0 1.0 |

El piano elèctric, l'orgue Hammond, el pad, la guitarra de niló, el baix sintètic i les caixes de
ritmes 808 i 909 són sintetitzats al navegador (`src/lib/player/synth.ts`, `organ.ts` i `engine.ts`);
també són el recurs de qualsevol instrument gravat que no carregui.
