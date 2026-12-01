import {
  findMatchingCloseParen,
  findMatchingOpenParen,
  snapTrigZero,
  evaluateSafeArithmetic,
  evalExpressionRecursive,
  checkBalancedParentheses,
  formatCalcNumber,
} from './core/calculator-core.js';

var expression2 = "";
var tokenPairs = [];
var lastDisplay2Len = 0;

function hasImplicitMultPrefix(x, includeDot) {
    if (!x) return false;
    var ch = x[x.length - 1];
    return ch === ")" || ch === "!" || ch === "π" || ch === "e" || ch === "\u00B2" || ch === "%" || (ch >= "0" && ch <= "9") || (Boolean(includeDot) && ch === ".");
}

function isNonFiniteResult() {
    return expression2 == "Error" || expression2 == "NaN" || expression2 == "Infinity" || expression2 == "-Infinity";
}

function syncInitialZero(keepZeroAsOperand) {
    var m = document.getElementById("expression1");
    if (check === 1 && isNonFiniteResult()) {
        clr();
        if (m) m.value = "0";
    }
    if (check === 0 && expression2 === "" && m && m.value === "0") {
        if (keepZeroAsOperand) {
            expression2 = "0";
            tokenPairs = [{ dLen: 1, eLen: 1 }];
        } else {
            m.value = "";
        }
    }
}

function display1(val) {
    var m = document.getElementById("expression1");
    var valStr = String(val);
    var isDigitToken = valStr >= "0" && valStr <= "9" && valStr.length === 1;
    var isOpenParenToken = valStr === "(";
    if (check == 1 && valStr === ".") {
        clr();
        display2("0.");
        display3("0.");
        return;
    }
    syncInitialZero(!isDigitToken && !isOpenParenToken);
    var x = m.value;
    var lastCh = x ? x[x.length - 1] : "";
    var hasPostfixNonDigit =
        lastCh === ")" ||
        lastCh === "!" ||
        lastCh === "π" ||
        lastCh === "e" ||
        lastCh === "\u00B2" ||
        lastCh === "%";
    if (check == 0 && ((isOpenParenToken && hasImplicitMultPrefix(x, true)) || (isDigitToken && hasPostfixNonDigit))) {
        multiply();
    }
    if (check == 1 && valStr == ")") {
        clr();
    }
    else {
        display2(val);
        display3(val);
    }
}
function display2(val) {
    var valStr = String(val);
    if (check == 1) {
        if (valStr == '0' || valStr == '1' || valStr == '2' || valStr == '3' || valStr == '4' || valStr == '5' || valStr == '6' || valStr == '7' || valStr == '8' || valStr == '9' || valStr == "." || valStr == "0." || valStr == "(" || valStr == ")" || valStr == "sin(" || valStr == "cos(" || valStr == "tan(" || valStr == "log(" || valStr == "ln(" || valStr == "π" || valStr == "e" || valStr == "√(" || valStr == "abs(") {
            clr();
        }
        else if (expression2 == "Error" || expression2 == "NaN" || expression2 == "Infinity" || expression2 == "-Infinity") {
            clr();
        }
        else {
            check = 0;
        }
    }
    var m = document.getElementById("expression1");
    m.value += valStr;
    lastDisplay2Len = valStr.length;
    scroll_right();
}
function display3(val) {
    var valStr = String(val);
    if (check == 1) {
        if (valStr == '0' || valStr == '1' || valStr == '2' || valStr == '3' || valStr == '4' || valStr == '5' || valStr == '6' || valStr == '7' || valStr == '8' || valStr == '9' || valStr == "." || valStr == "0." || valStr == "(" || valStr == ")" || valStr == "sss(" || valStr == "ccc(" || valStr == "ttt(" || valStr == "lll(" || valStr == "jj(" || valStr == String(Math.PI) || valStr == String(Math.E) || valStr == "√(" || valStr == "aaa(") {
            clr();
        }
        else if (expression2 == "Error" || expression2 == "NaN" || expression2 == "Infinity" || expression2 == "-Infinity") {
            clr();
        }
        else {
            check = 0;
        }
    }
    expression2 += valStr;
    tokenPairs.push({ dLen: lastDisplay2Len || valStr.length, eLen: valStr.length });
    scroll_right();
}

function failSolve(origExpr, detailMsg) {
    expression2 = "Error";
    document.getElementById("expression1").value = "Error";
    tokenPairs = [];
    var hist = document.getElementById("history");
    hist.value += "\n" + origExpr + " = Error" + (detailMsg ? ("\n" + detailMsg) : "");
    gfg_Run();
}

function solve() {
    var x = document.getElementById("expression1").value;
    if (!expression2) return;
    check = 1;

    if (expression2 === "Infinity" || expression2 === "-Infinity") {
        document.getElementById("expression1").value = expression2;
        var infHist = document.getElementById("history");
        infHist.value += "\n" + x + " = " + expression2;
        gfg_Run();
        return;
    }

    var y;
    try {
        y = evalExpressionRecursive(expression2);
    } catch (err) {
        var tempParen = checkBalancedParentheses(expression2);
        if (tempParen === 0) {
            failSolve(x, "Error: closing bracket has been used before an opening bracket.");
        } else if (tempParen === 1) {
            failSolve(x, "Error: brackets are not balanced.");
        } else {
            failSolve(x, "");
        }
        return;
    }

    if (y && typeof y === 'object' && y.calcError) {
        failSolve(x, y.calcError);
        return;
    }

    if (typeof y !== 'number' || Number.isNaN(y)) {
        temp = '';
        failSolve(x, "Math Error: undefined real result.");
        return;
    }

    var formatted = formatCalcNumber(y);

    temp = formatted;
    expression2 = String(formatted);
    document.getElementById("expression1").value = expression2;
    tokenPairs = [];
    for (var ti = 0; ti < expression2.length; ti++) {
        tokenPairs.push({ dLen: 1, eLen: 1 });
    }

    var hist = document.getElementById("history");
    hist.value += "\n" + x + " = " + expression2;
    gfg_Run();
}
var temp = '';
var check = 0; //added to check if the back button is pressed after the solve button
//bcz if solve is pressed after back then the entire expression2 should get deleted

function back() {
    var v = document.getElementById("expression1").value;
    if (check == 1 || expression2 == "Error" || expression2 == "NaN" || expression2 == "Infinity" || expression2 == "-Infinity") {
        clr();
        return;
    }
    if (tokenPairs.length > 0) {
        var last = tokenPairs.pop();
        expression2 = expression2.substring(0, Math.max(0, expression2.length - last.eLen));
        document.getElementById("expression1").value = v.substring(0, Math.max(0, v.length - last.dLen));
        check = 0;
        return;
    }
    expression2 = expression2.substring(0, Math.max(0, expression2.length - 1));
    document.getElementById("expression1").value = v.substring(0, Math.max(0, v.length - 1));
    check = 0;
}
function clr() {
    document.getElementById("expression1").value = "";
    expression2 = "";
    tokenPairs = [];
    check = 0;
}
function allclr() {
    document.getElementById("history").value = "";
    document.getElementById("expression1").value = "";
    expression2 = "";
    tokenPairs = [];
    check = 0;
}
function clearHistory() {
    document.getElementById("history").value = "";
}
function gfg_Run() {
    var text = document.getElementById('history');
    text.scrollTop = text.scrollHeight;
}
function scroll_right() {
    var text = document.getElementById("expression1");
    text.scrollLeft = text.scrollWidth;
}
function runtwofunction() {
    solve();
    gfg_Run();
}
function answer() {
    var ansStr = String(temp);
    if (!ansStr) return;
    if (check == 1) {
        clr();
    } else {
        syncInitialZero(false);
    }
    var x = document.getElementById("expression1").value;
    if (hasImplicitMultPrefix(x, true)) {
        multiply();
    }
    display2(ansStr);
    display3(ansStr);
    check = 0;
}
function pi() {
    syncInitialZero(false);
    var x = document.getElementById("expression1").value;
    if (check == 0 && hasImplicitMultPrefix(x, true)) {
        multiply();
    }
    display2('π');
    display3(Math.PI);
    check = 0;
}
function e() {
    syncInitialZero(false);
    var x = document.getElementById("expression1").value;
    if (check == 0 && hasImplicitMultPrefix(x, true)) {
        multiply();
    }
    display2('e');
    display3(Math.E);
    check = 0;
}
function power() {
    syncInitialZero(true);
    display2('^');
    display3('**');
    check = 0;
}
function multiply() {
    syncInitialZero(true);
    display2('\u00D7');
    display3('*');
    check = 0;
}
function square() {
    syncInitialZero(true);
    display2('\u00B2');
    display3('**2');
    check = 0;
}
function squareroot() {
    syncInitialZero(false);
    var x = document.getElementById("expression1").value;
    if (check == 0 && hasImplicitMultPrefix(x, true)) {
        multiply();
    }
    display2('√(');
    display3('√(');
    check = 0;
}
function factorial() {
    syncInitialZero(true);
    display2('!');
    display3('!');
    check = 0;
}
function percentage() {
    syncInitialZero(true);
    display2('%');
    display3('%');
    check = 0;
}
function sinfn() {
    syncInitialZero(false);
    var x = document.getElementById("expression1").value;
    if (check == 0 && hasImplicitMultPrefix(x, true)) {
        multiply();
    }
    display2('sin(');
    display3('sss(');
    check = 0;
    var h = document.getElementById("history");
    var m = h.value.indexOf('Enter');
    if (m < 0) {
        h.value += "\n" + "Enter angle in degree.";
        gfg_Run();
    }
}
function cosfn() {
    syncInitialZero(false);
    var x = document.getElementById("expression1").value;
    if (check == 0 && hasImplicitMultPrefix(x, true)) {
        multiply();
    }
    display2('cos(');
    display3('ccc(');////intentionally written ccc so to avoid letter s which is present in sin as well.
    check = 0;
    var h = document.getElementById("history");
    var m = h.value.indexOf('Enter');
    if (m < 0) {
        h.value += "\n" + "Enter angle in degree.";
        gfg_Run();
    }
}
function tanfn() {
    syncInitialZero(false);
    var x = document.getElementById("expression1").value;
    if (check == 0 && hasImplicitMultPrefix(x, true)) {
        multiply();
    }
    display2('tan(');
    display3('ttt(');
    check = 0;
    var h = document.getElementById("history");
    var m = h.value.indexOf('Enter');
    if (m < 0) {
        h.value += "\n" + "Enter angle in degree.";
        gfg_Run();
    }
}
function logfn() {
    syncInitialZero(false);
    var x = document.getElementById("expression1").value;
    if (check == 0 && hasImplicitMultPrefix(x, true)) {
        multiply();
    }
    display2('log(');
    display3('lll(');
    check = 0;
}
function lnfn() {
    syncInitialZero(false);
    var x = document.getElementById("expression1").value;
    if (check == 0 && hasImplicitMultPrefix(x, true)) {
        multiply();
    }
    display2('ln(');
    display3('jj(');////intentionally written jj so to avoid letter l which is present in log as well.
    check = 0;
}
function abs() {
    syncInitialZero(false);
    var x = document.getElementById("expression1").value;
    if (check == 0 && hasImplicitMultPrefix(x, true)) {
        multiply();
    }
    display2('abs(');
    display3('aaa(');
    check = 0;
}
function exp() {
    if (check == 1 && isNonFiniteResult()) {
        clr();
    }
    syncInitialZero(true);
    var alreadyInSci = /e[+-]?[0-9]*$/i.test(expression2);
    if (check == 0 && alreadyInSci) {
        return;
    }
    var canAttachSci = /(?:[0-9]|[0-9]\.)$/.test(expression2) && !alreadyInSci;
    if (canAttachSci) {
        display2('\u00D710^');
        display3('e');
    } else {
        var x = document.getElementById("expression1").value;
        if (expression2 !== "" && hasImplicitMultPrefix(x, true)) {
            multiply();
        }
        display2('1\u00D710^');
        display3('1e');
    }
    check = 0;
}

if (typeof document !== 'undefined') {
    document.addEventListener('click', function (ev) {
        var btn = ev.detail > 0 && ev.target && ev.target.closest ? ev.target.closest('.calc-btn, #clearHistoryBtn') : null;
        if (btn && typeof btn.blur === 'function') btn.blur();
    });
    document.addEventListener('keydown', keyPressed);
}

function keyPressed(e){
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
    if ((tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) && e.target.id !== 'expression1') return;
    if ((tag === 'BUTTON' || tag === 'A') && (e.key === 'Enter' || e.key === ' ')) return;
    if (tag === 'BUTTON' && e.target && typeof e.target.blur === 'function' && /^[0-9.+\-*/()!^%sScCtTpPe=]$|^Delete$|^Backspace$/.test(e.key)) {
        e.target.blur();
    }

    if(e.key=="1"){
        display1(1);
    }else if(e.key=="2"){
        display1(2);
    }else if(e.key=="3"){
        display1(3);
    }else if(e.key=="4"){
        display1(4);
    }else if(e.key=="5"){
        display1(5);
    }else if(e.key=="6"){
        display1(6);
    }else if(e.key=="7"){
        display1(7);
    }else if(e.key=="8"){
        display1(8);
    }else if(e.key=="9"){
        display1(9);
    }else if(e.key=="0"){
        display1(0);
    }
    
    else if(e.key=="."){
        display1('.');
    }else if(e.key=="("){
        display1('(');
    }else if(e.key==")"){
        display1(')');
    }


    else if(e.key=="/"){
        display1('/');
    }else if(e.key=="*"){
        multiply();
    }else if(e.key=="+"){
        display1('+');
    }else if(e.key=="-"){
        display1('-');
    }else if(e.key=="=" || e.key=="Enter"){
        e.preventDefault();
        runtwofunction();
    }else if(e.key=="Delete" || e.key=="Backspace"){
        e.preventDefault();
        back();
    }
    
    else if(e.key=="s" || e.key=="S"){
        sinfn();
    }else if(e.key=="c" || e.key=="C"){
        cosfn();
    }else if(e.key=="t" || e.key=="T"){
        tanfn();
    }else if(e.key=="p" || e.key=="P"){
        pi();
    }else if(e.key=="!"){
        factorial();
    }else if(e.key=="^"){
        power();
    }else if(e.key=="%"){
        percentage();
    }
}

if (typeof window !== 'undefined') {
    Object.assign(window, {
        display1,
        clr,
        allclr,
        clearHistory,
        back,
        runtwofunction,
        answer,
        pi,
        e,
        power,
        multiply,
        square,
        squareroot,
        factorial,
        percentage,
        sinfn,
        cosfn,
        tanfn,
        logfn,
        lnfn,
        abs,
        exp,
    });
}