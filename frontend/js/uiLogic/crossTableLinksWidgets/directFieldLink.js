import { bidirectionalFieldLink } from './BidirectionalLink.js';

/**
 * A link whose selections only go from data-set X (dataSet1) to data-set Y (dataSet2).
 * Same card and same state as the bidirectional link: only the direction changes.
 */
export class directFieldLink extends bidirectionalFieldLink {
    static UIWidgetName = 'Direct Link';
    static _views = new Map();

    get isBidirectional() {
        return false;
    }
}
