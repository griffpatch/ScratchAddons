/** Identifies a block independently of the currently rendered Blockly workspace. */
export default class BlockInstance {
  constructor(targetId, id) {
    this.targetId = targetId;
    this.id = id;
  }
}
