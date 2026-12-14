# Screen flow

How the [mockup screens](README.md) connect. Edit this file when a screen or a path changes.

```mermaid
flowchart LR
  subgraph getIn["Getting in"]
    first["First screen"]
    email["Email and password"]
    username["Username"]
    photo["Name and photo"]
    notifAsk["Turn on notifications"]
    login["Log in"]
    wrong["Wrong password"]
    forgot["Forgot password (not built)"]
    heim["Heimdall username"]
  end
  subgraph tabs["Home tabs"]
    chats["Chats"]
    calls["Calls (not built)"]
    people["People"]
    you["You"]
  end
  subgraph chatList["Chat list"]
    newMsg["New message"]
    pick["New group: people"]
    groupName["New group: name"]
    search["Search"]
    selectChats["Select chats"]
    requests["Message requests"]
    archived["Archived"]
  end
  subgraph talk["Conversation"]
    groupChat["Group chat"]
    direct["Direct chat"]
    actions["Message actions"]
    msgInfo["Message info"]
    selMsg["Select messages"]
    forward["Forward (not built)"]
    inChat["Search in chat"]
    blocked["Blocked chat"]
    inCall["In a call (not built)"]
  end
  subgraph peopleGroups["People and groups"]
    groupInfo["Group info"]
    profile["Profile"]
    addPeople["Add people"]
    groupSet["Group settings"]
    media["Media, links and files (not built)"]
  end
  subgraph settings["Settings"]
    editProfile["Edit profile"]
    notif["Notifications"]
    privacy["Privacy and security"]
    prefs["Chats and appearance"]
    storage["Data and storage (not built)"]
    account["Account"]
    devices["Devices (not built)"]
    blockedList["Blocked people"]
  end

  first -->|"Create account"| email --> username --> photo --> notifAsk --> chats
  first -->|"Log in"| login --> chats
  first -->|"Heimdall"| heim --> notifAsk
  login --> wrong
  login --> forgot

  chats --- calls
  chats --- people
  chats --- you

  chats --> newMsg --> pick --> groupName --> groupChat
  chats --> search --> direct
  chats --> selectChats
  chats --> requests -->|"Accept"| direct
  chats --> archived
  chats --> groupChat
  chats --> direct

  groupChat --> actions --> msgInfo
  actions --> selMsg --> forward
  groupChat --> inChat
  groupChat --> groupInfo
  direct --> profile
  profile -->|"Block"| blocked
  direct --> inCall
  calls --> inCall
  people --> profile

  groupInfo --> addPeople
  groupInfo --> groupSet
  groupInfo --> media

  you --> editProfile
  you --> notif
  you --> privacy
  you --> prefs
  you --> storage
  you --> account
  privacy --> devices
  privacy --> blockedList
```
