-- The project got a new name, and the one user carries it. Nobody sees the mail address.
UPDATE `user` SET `name` = 'Seal', `email` = 'owner@seal.invalid' WHERE `email` = 'owner@slicer.invalid';
