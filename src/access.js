// Who may use a command: anyone, unless the command names an OzSystems attribute. Then only someone whose linked,
// active OzSystems account has it. When the database cannot be read, the answer is no.
//
// Discord also hides those commands from everyone without the attribute (visibility.js), but this is the check that
// counts: Discord's list can be a few minutes behind, and server admins always see every command.

import { DatabaseUnavailable } from './db.js';

/** 'bot admin' -> 'Bot Admin', as members see attributes on the website. */
export function attributeLabel(attribute) {
  return attribute.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/**
 * For a command that opens a form, which Discord only waits three seconds for: when the database takes too long, the form
 * is opened anyway. checkAccess decides when it comes back.
 */
export async function checkAccessToOpen(command, discordId, db, ozsystemsUrl, waitMs = 1000) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, waitMs, { allowed: true });
  });
  try {
    return await Promise.race([checkAccess(command, discordId, db, ozsystemsUrl), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** @returns {Promise<{allowed: true} | {allowed: false, message: string, reason: string}>} */
export async function checkAccess(command, discordId, db, ozsystemsUrl) {
  if (!command.attribute) {
    return { allowed: true };
  }

  const label = attributeLabel(command.attribute);

  try {
    const member = await db.member(discordId, command.attribute);

    if (!member) {
      return {
        allowed: false,
        reason: 'no linked account',
        message: `You need the **${label}** attribute on OzSystems. Link your Discord account first: ${ozsystemsUrl}/profile/discord/refresh`,
      };
    }

    if (member.hasAttribute) {
      return { allowed: true };
    }

    return { allowed: false, reason: `no ${command.attribute} (CID ${member.cid})`, message: `You need the **${label}** attribute on OzSystems to use this.` };
  } catch (err) {
    if (!(err instanceof DatabaseUnavailable)) {
      throw err;
    }
    return { allowed: false, reason: err.message, message: "Couldn't check your OzSystems attributes just now. Try again shortly." };
  }
}
