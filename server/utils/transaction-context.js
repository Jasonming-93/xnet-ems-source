const { RedBeanNode } = require("redbean-node/dist/redbean-node");
const { AsyncLocalStorage } = require("async_hooks");

const transactionStorage = new AsyncLocalStorage();

// Hook RedBeanNode prototype to support AsyncLocalStorage transaction propagation
const originalKnexDescriptor = Object.getOwnPropertyDescriptor(RedBeanNode.prototype, "knex");
const originalIsTransaction = RedBeanNode.prototype.isTransaction;

Object.defineProperty(RedBeanNode.prototype, "knex", {
    get() {
        const activeTrx = transactionStorage.getStore();
        if (activeTrx) {
            return activeTrx;
        }
        if (originalKnexDescriptor && originalKnexDescriptor.get) {
            return originalKnexDescriptor.get.call(this);
        }
        return this._knex;
    },
    configurable: true,
    enumerable: true
});

RedBeanNode.prototype.isTransaction = function () {
    const activeTrx = transactionStorage.getStore();
    if (activeTrx) {
        return true;
    }
    return originalIsTransaction.call(this);
};

module.exports = {
    transactionStorage,
    runInTransaction: (trx, fn) => {
        return transactionStorage.run(trx, fn);
    }
};
