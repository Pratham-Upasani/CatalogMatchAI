import pg from 'pg';

export const postgresTypes = {
  getTypeParser(oid, format) {
    if (oid === pg.types.builtins.INT8 && format !== 'binary') {
      return (value) => {
        const number = Number(value);
        if (!Number.isSafeInteger(number))
          throw new RangeError('PostgreSQL integer exceeds JavaScript precision.');
        return number;
      };
    }
    return pg.types.getTypeParser(oid, format);
  },
};
