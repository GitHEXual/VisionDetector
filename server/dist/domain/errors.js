export class TurnpikeError extends Error {
    constructor(message) {
        super(message);
        this.name = "TurnpikeError";
    }
}
export class AuthenticationError extends TurnpikeError {
    constructor(message) {
        super(message);
        this.name = "AuthenticationError";
    }
}
export class AuthorizationRequired extends TurnpikeError {
    constructor(message = "Нет авторизации") {
        super(message);
        this.name = "AuthorizationRequired";
    }
}
export class ExternalApiError extends TurnpikeError {
    statusCode;
    constructor(message, statusCode = 502) {
        super(message);
        this.name = "ExternalApiError";
        this.statusCode = statusCode;
    }
}
export class TransientExternalApiError extends ExternalApiError {
    constructor(message = "Сервис временно ответил ошибкой. Страница перезагрузится автоматически.", statusCode = 503) {
        super(message, statusCode);
        this.name = "TransientExternalApiError";
    }
}
export function isTransientNullReferenceApiError(text) {
    if (!text)
        return false;
    return String(text).toLowerCase().includes("object reference not set to an instance of an object");
}
//# sourceMappingURL=errors.js.map