// Diccionari ca — editor (/app/editor i src/components/editor/*)

export const editor = {
  page: {
    titols: {
      novaCancoTitol: "Nova cançó",
      novaCancoSubtitol: "Escriu la lletra de la cançó",
      editarCancoTitol: "Editar cançó",
      editarCancoSubtitol: "Modifica i guarda els canvis",
      editarPrivadaSubtitol: "Cançó privada: només la veus tu",
      editarArranjamentSubtitol: (original: string) => `Arranjament de «${original}»: només el veus tu`,
      versioPropiaTitol: "La teva versió",
      versioPropiaSubtitol:
        "Desa els canvis com a arranjament privat teu. La cançó pública no es modifica.",
    },
    backLinks: {
      lesMevesCancons: "← Les meves cançons",
      panellCancons: "← Cançons (admin)",
      canconer: "← Cançoner",
    },
    saveButtons: {
      desarPrivada: "Desa com a cançó privada",
      desar: "Desa",
      modificarCanco: "Modifica la cançó",
      desarArranjament: "Desa com a arranjament",
      desarVersioPropia: "Desa la meva versió",
    },
    resetLabels: {
      descartarCanvis: "Descartar canvis",
      reset: "Reset",
    },
    placeholder: `Escriu aquí la lletra de la cançó.\nClic dret per inserir acords, clic mig per inserir seccions.`,
    seleccionaTonalitat: "Selecciona la tonalitat per a començar la cançó",
    carregant: "Carregant…",
  },

  confirmToast: {
    descartarCanvis: {
      missatge:
        "Descartar els canvis i tornar enrere? Es perdran les modificacions no guardades.",
      accio: "Sí, descartar",
    },
    desarPrivada: {
      missatge: "Desar la cançó com a privada? Només la veuràs tu (i qui vegi els cançoners on la posis).",
      accio: "Sí, desa-la",
    },
    desarArranjament: {
      missatge: "Desar aquests canvis com a arranjament privat? La cançó pública no es modificarà.",
      accio: "Sí, desa'l",
    },
    desarCanvisPrivada: {
      missatge: "Desar els canvis?",
      accio: "Sí, desa",
    },
    esborrarProgres: {
      missatge: "Esborrar tot el progrés? Es perdran títol, artista i contingut.",
      accio: "Sí, esborrar",
    },
    actualitzarCanco: {
      missatge: "Actualitzar la cançó a la base de dades pública?",
      accio: "Sí, actualitzar",
    },
  },

  toolbar: {
    inserirSeccioTitle: "Inserir títol de secció (o clic mig sobre la lletra)",
    inserirAcordTitle: "Inserir acord (o clic dret sobre la lletra)",
    desferTitle: "Desfer (Ctrl+Z)",
    referTitle: "Refer (Ctrl+Y)",
    dreceraMatoliTitle: "Drecera ratolí",
  },

  songHeader: {
    editarTitolTitle: "Clica per editar el títol",
    editarArtistaTitle: "Clica per editar l'artista",
    editarAlbumTitle: "Clica per editar l'àlbum",
    editarAnyTitle: "Clica per editar l'any",
    canviarTonalitatTitle: "Canvia la tonalitat",
    youtubePlaceholder: "https://www.youtube.com/watch?v=...",
    youtubeUrlNoValida: "URL de YouTube no vàlida",
    spotifyPlaceholder: "https://open.spotify.com/track/...",
    spotifyUrlNoValida: "URL de Spotify no vàlida",
    celleta: "Celleta",
    idioma: "Idioma",
    catala: "Català",
    castella: "Castellà",
    angles: "Anglès",
    altre: "Altre",
    etiquetes: "Etiquetes",
    etiquetesPlaceholder: "pop, rock, tradicional…",
  },

  keyPicker: {
    tonalitat: "Tonalitat",
    majors: "Majors",
    menors: "Menors",
  },

  sectionMenu: {
    eliminarSeccio: "Eliminar secció",
    afegirSeccio: "Afegir secció",
    canviarTipus: "Canviar tipus",
  },

  chordMenu: {
    modificador: "MODIFICADOR:",
    acordsDelTo: "ACORDS DEL TO:",
    cromatics: "CROMÀTICS:",
    eliminarAcord: "Eliminar acord",
  },

  sections: {
    estrofa: "Estrofa",
    tornada: "Tornada",
    preTornada: "Pre-tornada",
    pont: "Pont",
    solo: "Solo",
    instrumental: "Instrumental",
    interludi: "Interludi",
    intro: "Intro",
    outro: "Outro",
  },

  toasts: {
    cancoActualitzada: "Cançó actualitzada!",
    privadaDesada: "Cançó desada a Les meves cançons.",
    arranjamentDesat: "Arranjament desat.",
    errorGuardar: "Error en guardar.",
    progresEsborrat: "Progrés esborrat.",
    noSHaPogutCarregarCanco: "No s'ha pogut carregar la cançó.",
    titolArtistaContingutObligatoris: "Títol, artista i contingut són obligatoris.",
    youtubeNoValid: "Link de YouTube no vàlid.",
    spotifyNoValid: "Link de Spotify no vàlid.",
  },

  wysiwyg: {
    reproductorYoutube: "Reproductor YouTube",
  },

  findBar: {
    cercaPlaceholder: "Cerca…",
    reemplacaPlaceholder: "Reemplaça per…",
    anteriorTitle: "Anterior (Maj+Enter)",
    seguentTitle: "Següent (Enter)",
    reemplaca: "Reemplaça",
    reemplacaTot: "Reemplaça tot",
    reemplacaTitle: "Reemplaça la coincidència actual",
    reemplacaTotTitle: "Reemplaça totes les coincidències",
    tancaTitle: "Tanca (Esc)",
    senseResultats: "Sense resultats",
    // (n de N) — index 1-based de la coincidència activa sobre el total.
    comptador: (actual: number, total: number) => `${actual} de ${total}`,
  },
} as const
