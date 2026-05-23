function formatMac(input) {
    return input.replace(/[^a-fA-F0-9]/g, '').toUpperCase().match(/.{1,2}/g)?.join(':').substring(0, 17) || '';
}
console.log(formatMac("a"));
console.log(formatMac("ab"));
console.log(formatMac("abc"));
console.log(formatMac("ab:c"));
console.log(formatMac("ab:c:"));
console.log(formatMac("aa:bb:cc:dd:ee:ff:12"));
