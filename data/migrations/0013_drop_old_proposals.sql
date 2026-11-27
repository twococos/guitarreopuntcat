-- Les propostes passen a ser només metadades (taula nova a 0014). Les velles
-- portaven una cançó sencera en state = 2: les que quedin pendents tornen a ser
-- privades del seu autor, i l'estat 2 desapareix.
UPDATE `songs` SET `state` = 1 WHERE `state` = 2;--> statement-breakpoint
DROP TABLE `song_proposals`;
