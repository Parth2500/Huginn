# Privacy policy: draft

> **Not in force.** A draft for the person who runs the server to finish and publish. It was
> written from what the code stores and sends on 2026-12-30, not from a template. The parts in
> [square brackets] are theirs to fill in, and it needs a legal check before real users rely on it.
> Change it in the same pull request as any change to what Huginn keeps.

## Who runs this server

Huginn is software that anyone can host. This server is run by [name], and you can write to
[contact address]. They decide who can use it, and they can reach everything stored on it.

## What we keep, and why

| What | Why | For how long |
|---|---|---|
| Username, display name, bio, photo | So people can find and recognise you | Until you change them or delete your account |
| Email address | To sign you in. Nobody else sees it | Until you delete your account |
| Your password, only as a bcrypt hash | To sign you in | Until you delete your account |
| If you use Heimdall: your account number there, and the email it reports | To sign you in | Until you unlink it or delete your account |
| Messages, with who sent them, when, and edits | To deliver them and show your history on every device | Until deleted (see below) |
| Group names, descriptions, photos, members and roles | To run groups | As long as the group has members |
| How far you received and read each chat, and when | For ticks and message info | Until you delete your account |
| When you were last online | Shown to the people your privacy settings allow | Until you delete your account |
| Your reactions to messages | Shown to the people in that chat | Until you take them back or delete your account |
| Which messages you saved | Your list of saved messages, which only you see | Until you unsave them or delete your account |
| Groups you asked to join with an invite link, and who made each link | So an admin can let you in | Until you're let in, the group is gone or you delete your account |
| Reports you send to the moderators: who or which group, why, and a copy of the reported messages | So the moderators can act on them | As long as the person or group reported is here; your name goes when you delete your account |
| Reports about you: why, and a copy of the reported messages | The same. You aren't told, and the export doesn't say so | Until you delete your account |
| Calls: who, when, how long, and how they ended | Your call history | Until you delete your account; the other person's history keeps the call |
| Signed-in devices: browser or app name, sign-in time, last use | To keep you signed in, and so you can sign a device out | 30 days without use, 90 days at most, or until you sign out |
| For devices that can read encrypted chats: their public keys. The private keys never leave the device | So people can start an encrypted chat with you | Until you delete your account, or newer devices replace them |
| Push addresses for your browsers and phones | To send notifications | Until you sign out there |
| Settings (with your time zone, if you set quiet hours), blocked people, pins, mutes and archived chats | So they are the same on every device | Until you change them or delete your account |
| A log of recent changes to your chats, including message text | So a device that was away can catch up | 30 days |

**Messages are not end-to-end encrypted yet.** Whoever runs the server could read them in its
database. [Change this paragraph once encrypted chats are switched on for everyone.]

Failed sign-ins are counted for each email and internet address for 15 minutes, in memory only. To stop
spam, the server also counts recent actions such as messages, searches and sign-ups, for each person or
internet address, in memory only. The web server's own logs hold internet addresses and the pages asked for: [say how long they are kept].
[Say whether backups are made, how often, and how long they are kept: `scripts/backup.sh` keeps the
newest 14 unless told otherwise.]

There is no advertising, analytics or tracking, and the app loads nothing from other companies.

## Who else receives something

- **People you talk to** get your messages, your name and, if your settings allow it, your photo,
  online status and read receipts.
- **This server's moderators** get what you report: the reported messages, your reason and your name.
  They can't see anything else in your chats. The person you report isn't told.
- **Push services.** A notification to a browser goes through its maker (Google, Mozilla, Apple or
  Microsoft), encrypted so that they can't read it. A notification to the Android app goes through
  Google, which **can** read the sender's name and the preview. Turn previews off in Settings, then
  Notifications, to leave both out.
- **The person you call.** Calls go straight between the two devices where they can, so each side
  can learn the other's internet address. Otherwise they pass through this server's relay. Call
  audio is encrypted between the devices and never recorded.
- **Heimdall**, if you sign in with it, knows when you do.

A photo's address on this server is long and random, but anyone who has it can open the photo.

## Your choices

- **See and change** your profile, privacy and devices in Settings.
- **Take a copy:** Settings, then Account, then *Export my data*. You get one JSON file with
  everything above that is about you, except secrets: your password's hash, session tokens and push
  addresses.
- **Delete a message for everyone** within 15 minutes. Its text goes from the chat at once and from
  the log above within 30 days.
- **Delete your account:** Settings, then Account, then *Delete my account*. It happens at once and
  can't be undone.
  - Deleted: your profile, email, password, linked sign-ins, devices, encryption keys, settings,
    blocks, reports about you, notes to self, reactions, saved messages, read positions, requests to join a group, message requests nobody accepted, and chats nobody else is in.
  - Kept: messages you sent to other people. They are part of those people's chats, and show as from
    "Deleted account". To remove one, delete it for everyone before you delete your account.
  - Reports you sent stay, without your name. A report of a group can keep your messages, without your name.
  - Copies of your name and messages can stay on other people's devices, in files they exported, for
    up to 30 days in the log above, and in backups for as long as those are kept.
- [Add the rights the law gives people where you are, and which authority they can complain to.]

## Changes

[Say how you will tell people when this changes.] Last changed: [date].

---

## Notes for whoever finishes this

- Encrypted chats are built on the server but switched off. Deletion already destroys device keys and
  key packages, and the export marks encrypted messages without their text. When encrypted backups
  arrive, deletion must destroy those too, and an export with the text has to be made on a device.
- Restoring a backup brings back accounts deleted since it was made. Whoever restores one has to
  delete them again.
- A group its owner deletes for everyone disappears from the app, but its messages stay in the
  database. That is not in the text above because it should be fixed rather than explained.
