'use strict';

const { validate: validateTrials } = require('../operator/report.cjs');

// Preregistered in #114. Reverse each preceding order, use each permutation once.
const orders = Object.freeze(['ABC', 'CBA', 'BCA', 'ACB', 'CAB', 'BAC']);
const validate = rows => validateTrials(rows, [...orders.join('')]);

module.exports = { orders, validate };
