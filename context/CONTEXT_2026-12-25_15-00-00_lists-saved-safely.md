# bitvid asks before it starts a new list

Goal: subscriptions, blocks and topics are saved on top of the list the relays hold, also when some relays are silent.
Touches `js/ownList.js`, `js/nostr/askEveryRelay.js`, `js/ui/firstListQuestion.js`, `js/userBlocksKept.js` (all new) and the three list services.
Also touches the Subscribe button (`js/channelProfile.js`), the topic menu and the topics page, which show a press at once.
